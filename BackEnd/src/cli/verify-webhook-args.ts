import { parseArgs } from "node:util";

import { WEBHOOK_SIGNATURE_TOLERANCE_SECONDS } from "../deliveries/signature.js";

export const VERIFY_WEBHOOK_USAGE = `Usage:
  npm run verify-webhook -- --secret <secret> --timestamp <unix-seconds> --signature <hex> [--body <text> | --body-file <path>]
  npm run verify-webhook -- --self-test

Verifies a captured webhook delivery against the D13 contract:
HMAC-SHA256(secret, "<timestamp>.<body>") as lowercase hex, with a
300-second freshness window by default.

Options:
  --secret <secret>            Endpoint signing secret (whsec_...). Prefer
                               --secret-file or WEBHOOK_SIGNING_SECRET when
                               process arguments are visible to other users.
  --secret-file <path>         Read the signing secret from a file (trimmed).
  --timestamp <unix-seconds>   X-Webhook-Timestamp value.
  --signature <hex>            X-Webhook-Signature value.
  --body <text>                Exact request body text.
  --body-file <path>           Exact request body from a file (no trimming).
                               If neither body option is given, stdin is read.
  --tolerance-seconds <n>      Freshness and clock-skew window. Default: 300.
  --now <unix-seconds>         Clock override for tests and replay demos.
  --json                       Print a machine-readable result.
  --self-test                  Run the built-in accept/reject matrix.
  -h, --help                   Show this help.

Exit codes:
  0  Signature valid (or self-test passed)
  1  Request rejected (or self-test failed)
  2  Invalid arguments or unreadable input

Environment:
  WEBHOOK_SIGNING_SECRET       Fallback when neither secret option is given.`;

export interface VerifyWebhookArgs {
  help: boolean;
  selfTest: boolean;
  secret?: string;
  secretFile?: string;
  timestampSeconds: number;
  signature: string;
  body?: string;
  bodyFile?: string;
  toleranceSeconds: number;
  nowSeconds?: number;
  json: boolean;
}

export class VerifyWebhookArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VerifyWebhookArgsError";
  }
}

function normalizeOptional(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function parseUnixSeconds(
  value: string | undefined,
  option: string,
  required: boolean,
): number | undefined {
  if (value === undefined) {
    if (required) {
      throw new VerifyWebhookArgsError(`${option} is required`);
    }
    return undefined;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    throw new VerifyWebhookArgsError(
      `${option} must be a non-negative integer number of seconds`,
    );
  }

  const parsed = Number(trimmed);

  if (!Number.isSafeInteger(parsed)) {
    throw new VerifyWebhookArgsError(
      `${option} must be a safe non-negative integer number of seconds`,
    );
  }

  return parsed;
}

/**
 * Parses verifier arguments. Help and self-test bypass the captured-request
 * options so the script can explain itself or prove its behavior without any
 * external input.
 */
export function parseVerifyWebhookArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): VerifyWebhookArgs {
  let parsed: ReturnType<typeof parseArgs>;

  try {
    parsed = parseArgs({
      args: argv,
      options: {
        secret: { type: "string" },
        "secret-file": { type: "string" },
        timestamp: { type: "string" },
        signature: { type: "string" },
        body: { type: "string" },
        "body-file": { type: "string" },
        "tolerance-seconds": { type: "string" },
        now: { type: "string" },
        json: { type: "boolean" },
        "self-test": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid arguments";
    throw new VerifyWebhookArgsError(message);
  }

  const json = parsed.values.json === true;

  if (parsed.values.help === true) {
    return {
      help: true,
      selfTest: false,
      timestampSeconds: 0,
      signature: "",
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      json,
    };
  }

  if (parsed.values["self-test"] === true) {
    return {
      help: false,
      selfTest: true,
      timestampSeconds: 0,
      signature: "",
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      json,
    };
  }

  const secret = normalizeOptional(
    typeof parsed.values.secret === "string" ? parsed.values.secret : undefined,
  );
  const secretFile = normalizeOptional(
    typeof parsed.values["secret-file"] === "string"
      ? parsed.values["secret-file"]
      : undefined,
  );

  if (secret !== undefined && secretFile !== undefined) {
    throw new VerifyWebhookArgsError(
      "Use either --secret or --secret-file, not both",
    );
  }

  const envSecret = normalizeOptional(env["WEBHOOK_SIGNING_SECRET"]);

  if (
    secret === undefined &&
    secretFile === undefined &&
    envSecret === undefined
  ) {
    throw new VerifyWebhookArgsError(
      "A signing secret is required via --secret, --secret-file, or WEBHOOK_SIGNING_SECRET",
    );
  }

  // An explicit file wins over the environment; a direct flag wins over both.
  const resolvedSecret =
    secret ?? (secretFile === undefined ? envSecret : undefined);

  const body =
    typeof parsed.values.body === "string" ? parsed.values.body : undefined;
  const bodyFile = normalizeOptional(
    typeof parsed.values["body-file"] === "string"
      ? parsed.values["body-file"]
      : undefined,
  );

  if (body !== undefined && bodyFile !== undefined) {
    throw new VerifyWebhookArgsError(
      "Use either --body or --body-file, not both",
    );
  }

  const signatureValue =
    typeof parsed.values.signature === "string"
      ? parsed.values.signature.trim()
      : "";

  if (signatureValue.length === 0) {
    throw new VerifyWebhookArgsError("--signature is required");
  }

  const toleranceSeconds = parseUnixSeconds(
    typeof parsed.values["tolerance-seconds"] === "string"
      ? parsed.values["tolerance-seconds"]
      : undefined,
    "--tolerance-seconds",
    false,
  );
  const nowSeconds = parseUnixSeconds(
    typeof parsed.values.now === "string" ? parsed.values.now : undefined,
    "--now",
    false,
  );

  return {
    help: false,
    selfTest: false,
    ...(resolvedSecret === undefined ? {} : { secret: resolvedSecret }),
    ...(secretFile === undefined ? {} : { secretFile }),
    timestampSeconds:
      parseUnixSeconds(
        typeof parsed.values.timestamp === "string"
          ? parsed.values.timestamp
          : undefined,
        "--timestamp",
        true,
      ) ?? 0,
    signature: signatureValue,
    ...(body === undefined ? {} : { body }),
    ...(bodyFile === undefined ? {} : { bodyFile }),
    toleranceSeconds:
      toleranceSeconds ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
    ...(nowSeconds === undefined ? {} : { nowSeconds }),
    json,
  };
}
