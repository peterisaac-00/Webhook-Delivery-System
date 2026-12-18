import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runVerifyWebhook } from "../../src/cli/verify-webhook";
import { createLogCapture } from "../support/log-capture";

const SECRET = "whsec_test-secret";
const BODY = '{"hello":"world"}';
const TAMPERED_BODY = '{"hello":"tampered"}';
const TIMESTAMP = 1_700_000_000;
const SIGNATURE =
  "5485f863d5cd3c2458ccd29ccac0a8fe6d417f99ee93e78c8a6bdef39d71dcc6";

let directory: string;
let secretFile: string;
let bodyFile: string;
let tamperedBodyFile: string;

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function run(argv: string[]): Promise<CliResult> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const logCapture = createLogCapture();

  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout.push(args.map(String).join(" "));
  });
  vi.spyOn(process.stderr, "write").mockImplementation(((
    chunk: string | Uint8Array,
  ) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);

  const exitCode = await runVerifyWebhook(argv, {
    errorLogger: logCapture.logger,
  });

  if (logCapture.text() !== "") {
    stderr.push(logCapture.text());
  }

  return {
    exitCode,
    stdout: stdout.join("\n"),
    stderr: stderr.join("\n"),
  };
}

async function runWithRequest(
  overrides: { secret?: string; timestamp?: string; signature?: string; bodyFile?: string } = {},
): Promise<CliResult> {
  return run([
    "--secret",
    overrides.secret ?? SECRET,
    "--timestamp",
    overrides.timestamp ?? String(TIMESTAMP),
    "--signature",
    overrides.signature ?? SIGNATURE,
    "--body-file",
    overrides.bodyFile ?? bodyFile,
    "--now",
    String(TIMESTAMP),
  ]);
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "verify-webhook-"));
  secretFile = join(directory, "secret.txt");
  bodyFile = join(directory, "body.json");
  tamperedBodyFile = join(directory, "tampered.json");

  await writeFile(secretFile, `${SECRET}\n`, "utf8");
  await writeFile(bodyFile, BODY, "utf8");
  await writeFile(tamperedBodyFile, TAMPERED_BODY, "utf8");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

describe("verify-webhook CLI", () => {
  it("accepts a valid captured request using files", async () => {
    const result = await run([
      "--secret-file",
      secretFile,
      "--timestamp",
      String(TIMESTAMP),
      "--signature",
      SIGNATURE,
      "--body-file",
      bodyFile,
      "--now",
      String(TIMESTAMP),
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("VALID webhook signature");
    expect(result.stdout).toContain("timestamp: 1700000000 (0s old)");
    expect(result.stdout).not.toContain(SECRET);
  });

  it("rejects bad signatures, wrong secrets, stale timestamps, and tampered bodies", async () => {
    const badSignature = await runWithRequest({
      signature: `0${SIGNATURE.slice(1)}`,
    });
    expect(badSignature.exitCode).toBe(1);
    expect(badSignature.stdout).toContain("REJECTED (signature_mismatch)");

    const wrongSecret = await runWithRequest({ secret: "whsec_wrong-secret" });
    expect(wrongSecret.exitCode).toBe(1);
    expect(wrongSecret.stdout).toContain("REJECTED (signature_mismatch)");

    const stale = await run([
      "--secret",
      SECRET,
      "--timestamp",
      String(TIMESTAMP),
      "--signature",
      SIGNATURE,
      "--body-file",
      bodyFile,
      "--now",
      String(TIMESTAMP + 301),
    ]);
    expect(stale.exitCode).toBe(1);
    expect(stale.stdout).toContain("REJECTED (stale_timestamp)");

    const tamperedBody = await runWithRequest({ bodyFile: tamperedBodyFile });
    expect(tamperedBody.exitCode).toBe(1);
    expect(tamperedBody.stdout).toContain("REJECTED (signature_mismatch)");
  });

  it("prints a machine-readable result with --json", async () => {
    const result = await run([
      "--secret",
      SECRET,
      "--timestamp",
      String(TIMESTAMP),
      "--signature",
      `0${SIGNATURE.slice(1)}`,
      "--body-file",
      bodyFile,
      "--now",
      String(TIMESTAMP),
      "--json",
    ]);

    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      valid: false,
      code: "signature_mismatch",
      timestamp_seconds: TIMESTAMP,
      age_seconds: 0,
      tolerance_seconds: 300,
    });
  });

  it("runs the self-test matrix", async () => {
    const result = await run(["--self-test"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("9/9 cases behaved as expected.");
  });

  it("prints help without requiring request input", async () => {
    const result = await run(["--help"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage:");
  });

  it("returns exit code 2 for invalid arguments", async () => {
    const result = await run(["--timestamp", String(TIMESTAMP), "--signature", SIGNATURE]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("A signing secret is required");
  });

  it("returns exit code 2 for unreadable files", async () => {
    const missingSecret = await run([
      "--secret-file",
      join(directory, "missing-secret.txt"),
      "--timestamp",
      String(TIMESTAMP),
      "--signature",
      SIGNATURE,
      "--body-file",
      bodyFile,
    ]);

    expect(missingSecret.exitCode).toBe(2);
    expect(missingSecret.stderr).toContain("Could not read secret file");

    const missingBody = await run([
      "--secret",
      SECRET,
      "--timestamp",
      String(TIMESTAMP),
      "--signature",
      SIGNATURE,
      "--body-file",
      join(directory, "missing-body.json"),
    ]);

    expect(missingBody.exitCode).toBe(2);
    expect(missingBody.stderr).toContain("Could not read body file");
  });
});
