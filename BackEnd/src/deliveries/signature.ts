import { createHmac } from "node:crypto";

/**
 * D13/D25 webhook signature contract:
 *
 *   HMAC-SHA256(secret, <unix-seconds> + "." + rawBody)
 *
 * The digest is lowercase hex. The secret is the complete endpoint signing
 * secret as UTF-8 bytes, including the `whsec_` prefix. The body is the exact
 * stored `raw_payload` text, never a re-serialization.
 */
export const WEBHOOK_EVENT_ID_HEADER = "X-Webhook-Event-Id";
export const WEBHOOK_TIMESTAMP_HEADER = "X-Webhook-Timestamp";
export const WEBHOOK_SIGNATURE_HEADER = "X-Webhook-Signature";

/** D13: receivers should accept a timestamp within this window. */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;

export interface WebhookSignatureInput {
  /** Complete signing secret, including the `whsec_` prefix. */
  secret: string;
  /** Unix seconds; must be an integer so the signed string is unambiguous. */
  timestampSeconds: number;
  /** Exact event `raw_payload` text stored at ingestion. */
  rawBody: string;
}

/**
 * Computes the lowercase-hex signature for one delivery attempt. The timestamp
 * is bound into the MAC to limit replay (D13).
 */
export function computeWebhookSignature(input: WebhookSignatureInput): string {
  if (!Number.isInteger(input.timestampSeconds) || input.timestampSeconds < 0) {
    throw new Error("Webhook timestamp must be a non-negative integer");
  }

  return createHmac("sha256", Buffer.from(input.secret, "utf8"))
    .update(`${input.timestampSeconds}.`, "utf8")
    .update(input.rawBody, "utf8")
    .digest("hex");
}

export interface WebhookSignatureHeaders {
  [WEBHOOK_EVENT_ID_HEADER]: string;
  [WEBHOOK_TIMESTAMP_HEADER]: string;
  [WEBHOOK_SIGNATURE_HEADER]: string;
}

/**
 * Builds the three D25 delivery headers. Only the event ID, timestamp, and
 * signature travel on the wire; the secret never does.
 */
export function createWebhookSignatureHeaders(
  input: WebhookSignatureInput & { eventId: string },
): WebhookSignatureHeaders {
  return {
    [WEBHOOK_EVENT_ID_HEADER]: input.eventId,
    [WEBHOOK_TIMESTAMP_HEADER]: String(input.timestampSeconds),
    [WEBHOOK_SIGNATURE_HEADER]: computeWebhookSignature(input),
  };
}
