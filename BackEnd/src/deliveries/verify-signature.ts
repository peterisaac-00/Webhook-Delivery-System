import { createHmac, timingSafeEqual } from "node:crypto";

import { WEBHOOK_SIGNATURE_TOLERANCE_SECONDS } from "./signature.js";

/**
 * D13 receiver-side verification. A request is valid only when the signature
 * is well formed, the timestamp is inside the freshness window, and the
 * HMAC over `<timestamp>.<rawBody>` matches. The timestamp is part of the MAC,
 * so changing it (or the body, or the secret) invalidates the signature.
 */
export type WebhookVerificationFailureCode =
  | "invalid_timestamp"
  | "invalid_signature"
  | "stale_timestamp"
  | "future_timestamp"
  | "signature_mismatch";

export interface WebhookVerificationInput {
  /** Complete signing secret, including the `whsec_` prefix. */
  secret: string;
  /** `X-Webhook-Timestamp` parsed as Unix seconds. */
  timestampSeconds: number;
  /** Exact request body text, never a re-serialization. */
  rawBody: string;
  /** `X-Webhook-Signature` header value. */
  signature: string;
  /** Current Unix seconds; defaults to the system clock. */
  nowSeconds?: number;
  /** Allowed clock skew in either direction; defaults to 300 seconds. */
  toleranceSeconds?: number;
}

export interface WebhookVerificationSuccess {
  valid: true;
  timestampSeconds: number;
  /** `nowSeconds - timestampSeconds`; negative when the timestamp is ahead. */
  ageSeconds: number;
  toleranceSeconds: number;
}

export interface WebhookVerificationFailure {
  valid: false;
  code: WebhookVerificationFailureCode;
  message: string;
  timestampSeconds: number | null;
  ageSeconds: number | null;
  toleranceSeconds: number;
}

export type WebhookVerificationResult =
  | WebhookVerificationSuccess
  | WebhookVerificationFailure;

const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/i;

function currentUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
}

function failure(
  code: WebhookVerificationFailureCode,
  message: string,
  toleranceSeconds: number,
  timestampSeconds: number | null = null,
  ageSeconds: number | null = null,
): WebhookVerificationFailure {
  return {
    valid: false,
    code,
    message,
    timestampSeconds,
    ageSeconds,
    toleranceSeconds,
  };
}

/**
 * Verifies one captured webhook request. Freshness is checked before the MAC
 * so a stale timestamp is reported distinctly from a tampered signature.
 */
export function verifyWebhookSignature(
  input: WebhookVerificationInput,
): WebhookVerificationResult {
  if (input.secret.length === 0) {
    throw new Error("Webhook signing secret must not be empty");
  }

  const nowSeconds = input.nowSeconds ?? currentUnixSeconds();
  const toleranceSeconds =
    input.toleranceSeconds ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;

  assertNonNegativeInteger(nowSeconds, "nowSeconds");
  assertNonNegativeInteger(toleranceSeconds, "toleranceSeconds");

  if (
    !Number.isInteger(input.timestampSeconds) ||
    input.timestampSeconds < 0
  ) {
    return failure(
      "invalid_timestamp",
      "Timestamp must be a non-negative integer number of seconds",
      toleranceSeconds,
    );
  }

  const ageSeconds = nowSeconds - input.timestampSeconds;

  if (!SIGNATURE_PATTERN.test(input.signature)) {
    return failure(
      "invalid_signature",
      "Signature must be 64 hexadecimal characters",
      toleranceSeconds,
      input.timestampSeconds,
      ageSeconds,
    );
  }

  if (ageSeconds > toleranceSeconds) {
    return failure(
      "stale_timestamp",
      `Timestamp is ${ageSeconds} seconds old; the allowed tolerance is ${toleranceSeconds} seconds`,
      toleranceSeconds,
      input.timestampSeconds,
      ageSeconds,
    );
  }

  if (-ageSeconds > toleranceSeconds) {
    return failure(
      "future_timestamp",
      `Timestamp is ${-ageSeconds} seconds in the future; the allowed tolerance is ${toleranceSeconds} seconds`,
      toleranceSeconds,
      input.timestampSeconds,
      ageSeconds,
    );
  }

  // Recompute the documented D13 string directly with node:crypto instead of
  // calling the sender's signer, so a bug in the sender cannot also mask the
  // bug in verification.
  const expected = createHmac("sha256", Buffer.from(input.secret, "utf8"))
    .update(`${input.timestampSeconds}.`, "utf8")
    .update(input.rawBody, "utf8")
    .digest("hex");
  const supplied = input.signature.toLowerCase();

  if (
    !timingSafeEqual(
      Buffer.from(expected, "utf8"),
      Buffer.from(supplied, "utf8"),
    )
  ) {
    return failure(
      "signature_mismatch",
      "Signature does not match the secret, timestamp, and body",
      toleranceSeconds,
      input.timestampSeconds,
      ageSeconds,
    );
  }

  return {
    valid: true,
    timestampSeconds: input.timestampSeconds,
    ageSeconds,
    toleranceSeconds,
  };
}
