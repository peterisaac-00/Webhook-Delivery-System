import { describe, expect, it } from "vitest";

import {
  parseVerifyWebhookArgs,
  VerifyWebhookArgsError,
} from "../../src/cli/verify-webhook-args";
import { WEBHOOK_SIGNATURE_TOLERANCE_SECONDS } from "../../src/deliveries/signature";

const BASE_ARGS = [
  "--secret",
  " whsec_test-secret ",
  "--timestamp",
  "1700000000",
  "--signature",
  " 5485f863d5cd3c2458ccd29ccac0a8fe6d417f99ee93e78c8a6bdef39d71dcc6 ",
];

describe("parseVerifyWebhookArgs", () => {
  it("parses a captured request with defaults", () => {
    expect(parseVerifyWebhookArgs(BASE_ARGS, {})).toEqual({
      help: false,
      selfTest: false,
      secret: "whsec_test-secret",
      timestampSeconds: 1_700_000_000,
      signature:
        "5485f863d5cd3c2458ccd29ccac0a8fe6d417f99ee93e78c8a6bdef39d71dcc6",
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      json: false,
    });
  });

  it("keeps body text exact and reads the other options", () => {
    const body = '  {"hello" : "world"}\n';

    expect(
      parseVerifyWebhookArgs(
        [
          ...BASE_ARGS,
          "--body",
          body,
          "--tolerance-seconds",
          "30",
          "--now",
          "1700000010",
          "--json",
        ],
        {},
      ),
    ).toMatchObject({
      body,
      toleranceSeconds: 30,
      nowSeconds: 1_700_000_010,
      json: true,
    });
  });

  it("accepts a body file instead of body text", () => {
    expect(
      parseVerifyWebhookArgs(
        [...BASE_ARGS, "--body-file", " fixtures/body.json "],
        {},
      ),
    ).toMatchObject({ bodyFile: "fixtures/body.json" });
  });

  it("accepts a secret file and prefers it over the environment", () => {
    expect(
      parseVerifyWebhookArgs(
        [
          "--secret-file",
          " secret.txt ",
          "--timestamp",
          "1700000000",
          "--signature",
          "abc",
        ],
        { WEBHOOK_SIGNING_SECRET: "whsec_from_env" },
      ),
    ).toMatchObject({ secretFile: "secret.txt" });
  });

  it("falls back to WEBHOOK_SIGNING_SECRET", () => {
    expect(
      parseVerifyWebhookArgs(
        ["--timestamp", "1700000000", "--signature", "abc"],
        { WEBHOOK_SIGNING_SECRET: " whsec_from_env " },
      ),
    ).toMatchObject({ secret: "whsec_from_env" });
  });

  it("shows help and self-test without a captured request", () => {
    expect(parseVerifyWebhookArgs(["--help"], {})).toEqual({
      help: true,
      selfTest: false,
      timestampSeconds: 0,
      signature: "",
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      json: false,
    });

    expect(parseVerifyWebhookArgs(["--self-test", "--json"], {})).toEqual({
      help: false,
      selfTest: true,
      timestampSeconds: 0,
      signature: "",
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      json: true,
    });
  });

  it("requires a secret from a flag, file, or environment", () => {
    expect(() =>
      parseVerifyWebhookArgs(
        ["--timestamp", "1700000000", "--signature", "abc"],
        {},
      ),
    ).toThrow(VerifyWebhookArgsError);

    expect(() =>
      parseVerifyWebhookArgs(
        ["--secret", "   ", "--timestamp", "1700000000", "--signature", "abc"],
        {},
      ),
    ).toThrow(VerifyWebhookArgsError);
  });

  it("rejects conflicting input options", () => {
    expect(() =>
      parseVerifyWebhookArgs(
        [...BASE_ARGS, "--secret-file", "secret.txt"],
        {},
      ),
    ).toThrow(/either --secret or --secret-file/);

    expect(() =>
      parseVerifyWebhookArgs([...BASE_ARGS, "--body", "a", "--body-file", "b"], {}),
    ).toThrow(/either --body or --body-file/);
  });

  it("requires a signature", () => {
    expect(() =>
      parseVerifyWebhookArgs(
        ["--secret", "whsec_test-secret", "--timestamp", "1700000000"],
        {},
      ),
    ).toThrow(/--signature is required/);
  });

  it("rejects invalid numeric options", () => {
    for (const value of ["", "-1", "1.5", "1e9", "abc"]) {
      expect(() =>
        parseVerifyWebhookArgs([...BASE_ARGS, "--tolerance-seconds", value], {}),
      ).toThrow(VerifyWebhookArgsError);
    }

    for (const timestamp of ["-1", "1.5", "abc"]) {
      expect(() =>
        parseVerifyWebhookArgs(
          ["--secret", "whsec_test-secret", "--timestamp", timestamp, "--signature", "abc"],
          {},
        ),
      ).toThrow(VerifyWebhookArgsError);
    }

    expect(() =>
      parseVerifyWebhookArgs(
        [...BASE_ARGS, "--now", "9007199254740992"],
        {},
      ),
    ).toThrow(/safe/);
  });

  it("rejects unknown options and positionals", () => {
    expect(() =>
      parseVerifyWebhookArgs([...BASE_ARGS, "--verbose"], {}),
    ).toThrow(VerifyWebhookArgsError);

    expect(() =>
      parseVerifyWebhookArgs([...BASE_ARGS, "extra"], {}),
    ).toThrow(VerifyWebhookArgsError);
  });
});
