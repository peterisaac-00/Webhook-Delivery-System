import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  computeWebhookSignature,
  createWebhookSignatureHeaders,
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from "../../src/deliveries/signature";

const SECRET = "whsec_test-secret";
const RAW_BODY = '{"hello":"world"}';
const TIMESTAMP = 1_700_000_000;

// Independently computed value for the documented D13/D25 contract. Hard-coded
// so an accidental change to the signed string or encoding fails loudly.
const EXPECTED_SIGNATURE =
  "5485f863d5cd3c2458ccd29ccac0a8fe6d417f99ee93e78c8a6bdef39d71dcc6";

describe("webhook signature service", () => {
  it("signs timestamp + '.' + rawBody as lowercase HMAC-SHA256 hex", () => {
    expect(
      computeWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
      }),
    ).toBe(EXPECTED_SIGNATURE);
  });

  it("uses the complete secret, including the whsec_ prefix", () => {
    const withoutPrefix = computeWebhookSignature({
      secret: "test-secret",
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
    });

    expect(withoutPrefix).toBe(
      "f85455a1b55ea86f7a15f5f9923d0abc4b888da84ec485f2ff358f427776beca",
    );
    expect(withoutPrefix).not.toBe(EXPECTED_SIGNATURE);
  });

  it("is accepted by an independent verifier", () => {
    const signature = computeWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
    });

    const verified = createHmac("sha256", Buffer.from(SECRET, "utf8"))
      .update(`${TIMESTAMP}.${RAW_BODY}`, "utf8")
      .digest("hex");

    expect(signature).toBe(verified);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when the body or secret is tampered with", () => {
    const signature = computeWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
    });

    expect(
      computeWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP,
        rawBody: '{"hello":"tampered"}',
      }),
    ).not.toBe(signature);

    expect(
      computeWebhookSignature({
        secret: "whsec_wrong-secret",
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
      }),
    ).not.toBe(signature);

    expect(
      computeWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP + 1,
        rawBody: RAW_BODY,
      }),
    ).not.toBe(signature);
  });

  it("builds the three documented delivery headers", () => {
    expect(
      createWebhookSignatureHeaders({
        secret: SECRET,
        eventId: "11111111-1111-4111-8111-111111111111",
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
      }),
    ).toEqual({
      [WEBHOOK_EVENT_ID_HEADER]: "11111111-1111-4111-8111-111111111111",
      [WEBHOOK_TIMESTAMP_HEADER]: String(TIMESTAMP),
      [WEBHOOK_SIGNATURE_HEADER]: EXPECTED_SIGNATURE,
    });
  });

  it("rejects a timestamp that is not a non-negative integer", () => {
    expect(() =>
      computeWebhookSignature({
        secret: SECRET,
        timestampSeconds: 1.5,
        rawBody: RAW_BODY,
      }),
    ).toThrow(/non-negative integer/);

    expect(() =>
      computeWebhookSignature({
        secret: SECRET,
        timestampSeconds: -1,
        rawBody: RAW_BODY,
      }),
    ).toThrow(/non-negative integer/);
  });
});
