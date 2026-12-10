import { describe, expect, it } from "vitest";

import {
  computeWebhookSignature,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
} from "../../src/deliveries/signature";
import { verifyWebhookSignature } from "../../src/deliveries/verify-signature";

const SECRET = "whsec_test-secret";
const WRONG_SECRET = "whsec_wrong-secret";
const RAW_BODY = '{"hello":"world"}';
const TAMPERED_BODY = '{"hello":"tampered"}';
const TIMESTAMP = 1_700_000_000;

// The same independent D13 vector used by the signature service tests.
const EXPECTED_SIGNATURE =
  "5485f863d5cd3c2458ccd29ccac0a8fe6d417f99ee93e78c8a6bdef39d71dcc6";

function sign(
  options: {
    secret?: string;
    timestampSeconds?: number;
    rawBody?: string;
  } = {},
): string {
  return computeWebhookSignature({
    secret: options.secret ?? SECRET,
    timestampSeconds: options.timestampSeconds ?? TIMESTAMP,
    rawBody: options.rawBody ?? RAW_BODY,
  });
}

describe("verifyWebhookSignature", () => {
  it("accepts the documented D13 vector", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP,
    });

    expect(result).toEqual({
      valid: true,
      timestampSeconds: TIMESTAMP,
      ageSeconds: 0,
      toleranceSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
    });
  });

  it("accepts either signature hex case", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE.toUpperCase(),
      nowSeconds: TIMESTAMP,
    });

    expect(result.valid).toBe(true);
  });

  it("accepts timestamps exactly on either freshness boundary", () => {
    for (const timestampSeconds of [
      TIMESTAMP - WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      TIMESTAMP + WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
    ]) {
      const result = verifyWebhookSignature({
        secret: SECRET,
        timestampSeconds,
        rawBody: RAW_BODY,
        signature: sign({ timestampSeconds }),
        nowSeconds: TIMESTAMP,
      });

      expect(result.valid).toBe(true);
    }
  });

  it("rejects a replayed request once the timestamp is stale", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP + WEBHOOK_SIGNATURE_TOLERANCE_SECONDS + 1,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "stale_timestamp",
      timestampSeconds: TIMESTAMP,
      ageSeconds: WEBHOOK_SIGNATURE_TOLERANCE_SECONDS + 1,
    });
  });

  it("rejects a timestamp too far in the future", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP - WEBHOOK_SIGNATURE_TOLERANCE_SECONDS - 1,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "future_timestamp",
    });
  });

  it("rejects a wrong secret", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: sign({ secret: WRONG_SECRET }),
      nowSeconds: TIMESTAMP,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "signature_mismatch",
    });
  });

  it("rejects a tampered body", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: TAMPERED_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "signature_mismatch",
    });
  });

  it("rejects a tampered timestamp inside the freshness window", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP + 1,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "signature_mismatch",
    });
  });

  it("rejects malformed signatures before comparing", () => {
    for (const signature of [
      "",
      "not-a-signature",
      EXPECTED_SIGNATURE.slice(0, 63),
      `${EXPECTED_SIGNATURE}0`,
      `${EXPECTED_SIGNATURE.slice(0, 63)}g`,
    ]) {
      const result = verifyWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
        signature,
        nowSeconds: TIMESTAMP,
      });

      expect(result).toMatchObject({
        valid: false,
        code: "invalid_signature",
      });
    }
  });

  it("rejects malformed timestamps", () => {
    for (const timestampSeconds of [-1, 1.5, Number.NaN]) {
      const result = verifyWebhookSignature({
        secret: SECRET,
        timestampSeconds,
        rawBody: RAW_BODY,
        signature: EXPECTED_SIGNATURE,
        nowSeconds: TIMESTAMP,
      });

      expect(result).toMatchObject({
        valid: false,
        code: "invalid_timestamp",
      });
    }
  });

  it("honors a custom tolerance", () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampSeconds: TIMESTAMP,
      rawBody: RAW_BODY,
      signature: EXPECTED_SIGNATURE,
      nowSeconds: TIMESTAMP + 10,
      toleranceSeconds: 5,
    });

    expect(result).toMatchObject({
      valid: false,
      code: "stale_timestamp",
      toleranceSeconds: 5,
    });
  });

  it("rejects an empty secret and invalid clock inputs", () => {
    expect(() =>
      verifyWebhookSignature({
        secret: "",
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
        signature: EXPECTED_SIGNATURE,
      }),
    ).toThrow(/secret/);

    expect(() =>
      verifyWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
        signature: EXPECTED_SIGNATURE,
        nowSeconds: -1,
      }),
    ).toThrow(/nowSeconds/);

    expect(() =>
      verifyWebhookSignature({
        secret: SECRET,
        timestampSeconds: TIMESTAMP,
        rawBody: RAW_BODY,
        signature: EXPECTED_SIGNATURE,
        toleranceSeconds: -1,
      }),
    ).toThrow(/toleranceSeconds/);
  });
});
