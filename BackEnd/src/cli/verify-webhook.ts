import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import type { Logger } from "pino";

import {
  verifyWebhookSignature,
  type WebhookVerificationResult,
} from "../deliveries/verify-signature.js";
import {
  createStderrLogger,
} from "../logging/logger.js";
import { redactSecrets } from "../security/redaction.js";
import {
  parseVerifyWebhookArgs,
  VERIFY_WEBHOOK_USAGE,
  VerifyWebhookArgsError,
  type VerifyWebhookArgs,
} from "./verify-webhook-args.js";
import { runWebhookSelfTest } from "./verify-webhook-self-test.js";

// CLI errors are structured JSON on stderr; stdout remains the verifier's
// human/JSON result contract (D19).
const defaultErrorLogger = createStderrLogger();

function printError(logger: Logger, message: string): void {
  logger.error(`Error: ${redactSecrets(message)}`);
}

export interface RunVerifyWebhookOptions {
  /** Test seam for asserting structured CLI error output. */
  errorLogger?: Logger;
}

async function resolveSecret(args: VerifyWebhookArgs): Promise<string> {
  if (args.secret !== undefined) {
    return args.secret;
  }

  if (args.secretFile === undefined) {
    throw new VerifyWebhookArgsError("A signing secret is required");
  }

  let contents: string;

  try {
    contents = await readFile(args.secretFile, "utf8");
  } catch {
    throw new VerifyWebhookArgsError(
      `Could not read secret file: ${args.secretFile}`,
    );
  }

  const secret = contents.trim();

  if (secret.length === 0) {
    throw new VerifyWebhookArgsError(
      `Secret file is empty: ${args.secretFile}`,
    );
  }

  return secret;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf8");
}

async function resolveBody(args: VerifyWebhookArgs): Promise<string> {
  if (args.body !== undefined) {
    return args.body;
  }

  if (args.bodyFile !== undefined) {
    try {
      // Body files are used byte-for-byte. Only the signature comparison is
      // case-insensitive; whitespace in the payload is always significant.
      return await readFile(args.bodyFile, "utf8");
    } catch {
      throw new VerifyWebhookArgsError(
        `Could not read body file: ${args.bodyFile}`,
      );
    }
  }

  if (process.stdin.isTTY) {
    throw new VerifyWebhookArgsError(
      "Provide --body, --body-file, or pipe the request body on stdin",
    );
  }

  return readStdin();
}

function ageLabel(ageSeconds: number): string {
  return ageSeconds >= 0
    ? `${ageSeconds}s old`
    : `${-ageSeconds}s in the future`;
}

function resultAsJson(result: WebhookVerificationResult): object {
  return {
    valid: result.valid,
    code: result.valid ? null : result.code,
    message: result.valid ? "Signature is valid" : result.message,
    timestamp_seconds: result.timestampSeconds,
    age_seconds: result.ageSeconds,
    tolerance_seconds: result.toleranceSeconds,
  };
}

function printVerificationHuman(result: WebhookVerificationResult): void {
  if (result.valid) {
    console.log("VALID webhook signature");
    console.log(
      `  timestamp: ${result.timestampSeconds} (${ageLabel(result.ageSeconds)})`,
    );
    console.log(`  tolerance: ${result.toleranceSeconds}s`);
    return;
  }

  console.log(`REJECTED (${result.code}): ${result.message}`);

  if (result.timestampSeconds !== null && result.ageSeconds !== null) {
    console.log(
      `  timestamp: ${result.timestampSeconds} (${ageLabel(result.ageSeconds)})`,
    );
  }

  console.log(`  tolerance: ${result.toleranceSeconds}s`);
}

function printSelfTest(json: boolean): boolean {
  const report = runWebhookSelfTest();
  const passedCount = report.outcomes.filter((outcome) => outcome.passed).length;

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return report.passed;
  }

  console.log(
    `Verifier self-test (tolerance ${report.toleranceSeconds}s, clock ${report.nowSeconds})`,
  );

  for (const outcome of report.outcomes) {
    const actual =
      outcome.actual === "valid"
        ? "accepted"
        : `rejected: ${outcome.actual}`;
    const status = outcome.passed ? "PASS" : "FAIL";
    console.log(`  ${status} ${outcome.name.padEnd(30)} ${actual}`);
  }

  console.log("");
  console.log(
    `${passedCount}/${report.outcomes.length} cases behaved as expected.`,
  );

  return report.passed;
}

export async function runVerifyWebhook(
  argv: string[],
  options: RunVerifyWebhookOptions = {},
): Promise<number> {
  const errorLogger = options.errorLogger ?? defaultErrorLogger;
  let args: VerifyWebhookArgs;

  try {
    args = parseVerifyWebhookArgs(argv);
  } catch (error) {
    if (error instanceof VerifyWebhookArgsError) {
      printError(errorLogger, error.message);
      process.stderr.write(`\n${VERIFY_WEBHOOK_USAGE}\n`);
      return 2;
    }
    throw error;
  }

  if (args.help) {
    console.log(VERIFY_WEBHOOK_USAGE);
    return 0;
  }

  if (args.selfTest) {
    return printSelfTest(args.json) ? 0 : 1;
  }

  try {
    const secret = await resolveSecret(args);
    const body = await resolveBody(args);

    const result = verifyWebhookSignature({
      secret,
      timestampSeconds: args.timestampSeconds,
      rawBody: body,
      signature: args.signature,
      ...(args.nowSeconds === undefined ? {} : { nowSeconds: args.nowSeconds }),
      toleranceSeconds: args.toleranceSeconds,
    });

    if (args.json) {
      console.log(JSON.stringify(resultAsJson(result), null, 2));
    } else {
      printVerificationHuman(result);
    }

    return result.valid ? 0 : 1;
  } catch (error) {
    if (error instanceof VerifyWebhookArgsError) {
      printError(errorLogger, error.message);
      return 2;
    }
    throw error;
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  runVerifyWebhook(process.argv.slice(2))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      const message = redactSecrets(
        error instanceof Error ? error.message : "Unknown error",
      );
      defaultErrorLogger.error(`Verifier failed: ${message}`);
      process.exitCode = 2;
    });
}
