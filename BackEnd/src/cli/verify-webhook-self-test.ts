import {
  computeWebhookSignature,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
} from "../deliveries/signature.js";
import {
  verifyWebhookSignature,
  type WebhookVerificationFailureCode,
  type WebhookVerificationInput,
} from "../deliveries/verify-signature.js";

export type WebhookSelfTestExpectation =
  | "valid"
  | WebhookVerificationFailureCode;

export interface WebhookSelfTestOutcome {
  name: string;
  expected: WebhookSelfTestExpectation;
  actual: WebhookSelfTestExpectation;
  passed: boolean;
}

export interface WebhookSelfTestReport {
  passed: boolean;
  nowSeconds: number;
  toleranceSeconds: number;
  outcomes: WebhookSelfTestOutcome[];
}

const SELF_TEST_SECRET = "whsec_test-secret";
const SELF_TEST_WRONG_SECRET = "whsec_wrong-secret";
const SELF_TEST_BODY = '{"hello":"world"}';

/**
 * Builds the accept/reject matrix used by `--self-test`. Each case is a real
 * call to the verifier; nothing is hard-coded to report success.
 */
export function runWebhookSelfTest(
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds: number = WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
): WebhookSelfTestReport {
  if (!Number.isInteger(nowSeconds) || nowSeconds < 0) {
    throw new Error("nowSeconds must be a non-negative integer");
  }

  if (!Number.isInteger(toleranceSeconds) || toleranceSeconds < 0) {
    throw new Error("toleranceSeconds must be a non-negative integer");
  }

  const sign = (secret: string, timestampSeconds: number, rawBody: string) =>
    computeWebhookSignature({ secret, timestampSeconds, rawBody });

  const validSignature = sign(SELF_TEST_SECRET, nowSeconds, SELF_TEST_BODY);

  const cases: Array<{
    name: string;
    input: WebhookVerificationInput;
    expected: WebhookSelfTestExpectation;
  }> = [
    {
      name: "valid request",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds,
        rawBody: SELF_TEST_BODY,
        signature: validSignature,
        nowSeconds,
        toleranceSeconds,
      },
      expected: "valid",
    },
    {
      name: "freshness boundary accepted",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds - toleranceSeconds,
        rawBody: SELF_TEST_BODY,
        signature: sign(
          SELF_TEST_SECRET,
          nowSeconds - toleranceSeconds,
          SELF_TEST_BODY,
        ),
        nowSeconds,
        toleranceSeconds,
      },
      expected: "valid",
    },
    {
      name: "bad signature",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds,
        rawBody: SELF_TEST_BODY,
        signature: "0".repeat(64),
        nowSeconds,
        toleranceSeconds,
      },
      expected: "signature_mismatch",
    },
    {
      name: "wrong secret",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds,
        rawBody: SELF_TEST_BODY,
        signature: sign(SELF_TEST_WRONG_SECRET, nowSeconds, SELF_TEST_BODY),
        nowSeconds,
        toleranceSeconds,
      },
      expected: "signature_mismatch",
    },
    {
      name: "stale timestamp",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds - toleranceSeconds - 1,
        rawBody: SELF_TEST_BODY,
        signature: sign(
          SELF_TEST_SECRET,
          nowSeconds - toleranceSeconds - 1,
          SELF_TEST_BODY,
        ),
        nowSeconds,
        toleranceSeconds,
      },
      expected: "stale_timestamp",
    },
    {
      name: "future timestamp",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds + toleranceSeconds + 1,
        rawBody: SELF_TEST_BODY,
        signature: sign(
          SELF_TEST_SECRET,
          nowSeconds + toleranceSeconds + 1,
          SELF_TEST_BODY,
        ),
        nowSeconds,
        toleranceSeconds,
      },
      expected: "future_timestamp",
    },
    {
      name: "tampered body",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds,
        rawBody: '{"hello":"tampered"}',
        signature: validSignature,
        nowSeconds,
        toleranceSeconds,
      },
      expected: "signature_mismatch",
    },
    {
      name: "tampered timestamp",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds + 1,
        rawBody: SELF_TEST_BODY,
        signature: validSignature,
        nowSeconds,
        toleranceSeconds,
      },
      expected: "signature_mismatch",
    },
    {
      name: "malformed signature",
      input: {
        secret: SELF_TEST_SECRET,
        timestampSeconds: nowSeconds,
        rawBody: SELF_TEST_BODY,
        signature: "not-a-signature",
        nowSeconds,
        toleranceSeconds,
      },
      expected: "invalid_signature",
    },
  ];

  const outcomes = cases.map((testCase) => {
    const result = verifyWebhookSignature(testCase.input);
    const actual: WebhookSelfTestExpectation = result.valid
      ? "valid"
      : result.code;

    return {
      name: testCase.name,
      expected: testCase.expected,
      actual,
      passed: actual === testCase.expected,
    };
  });

  return {
    passed: outcomes.every((outcome) => outcome.passed),
    nowSeconds,
    toleranceSeconds,
    outcomes,
  };
}
