import { describe, expect, it } from "vitest";

import { runWebhookSelfTest } from "../../src/cli/verify-webhook-self-test";

describe("runWebhookSelfTest", () => {
  it("accepts a valid request and rejects every tampering case", () => {
    const report = runWebhookSelfTest(1_700_000_000, 300);

    expect(report.passed).toBe(true);
    expect(report.nowSeconds).toBe(1_700_000_000);
    expect(report.toleranceSeconds).toBe(300);
    expect(report.outcomes).toHaveLength(9);
    expect(
      Object.fromEntries(
        report.outcomes.map((outcome) => [outcome.name, outcome.actual]),
      ),
    ).toEqual({
      "valid request": "valid",
      "freshness boundary accepted": "valid",
      "bad signature": "signature_mismatch",
      "wrong secret": "signature_mismatch",
      "stale timestamp": "stale_timestamp",
      "future timestamp": "future_timestamp",
      "tampered body": "signature_mismatch",
      "tampered timestamp": "signature_mismatch",
      "malformed signature": "invalid_signature",
    });
  });

  it("rejects invalid clock inputs", () => {
    expect(() => runWebhookSelfTest(-1)).toThrow(/nowSeconds/);
    expect(() => runWebhookSelfTest(1.5)).toThrow(/nowSeconds/);
    expect(() => runWebhookSelfTest(0, -1)).toThrow(/toleranceSeconds/);
    expect(() => runWebhookSelfTest(0, 1.5)).toThrow(/toleranceSeconds/);
  });
});
