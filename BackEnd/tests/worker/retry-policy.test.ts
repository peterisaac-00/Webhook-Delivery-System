import { describe, expect, it } from "vitest";

import {
  computeRetryDelayMs,
  MAX_DELIVERY_ATTEMPTS,
  RETRY_BASE_DELAYS_MS,
} from "../../src/worker/retry-policy";

describe("retry policy", () => {
  it("allows five total attempts with four retry delays", () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(5);
    expect(RETRY_BASE_DELAYS_MS).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it("applies full jitter across the whole base delay", () => {
    expect(computeRetryDelayMs(1, () => 0)).toBe(0);
    expect(computeRetryDelayMs(1, () => 0.5)).toBe(500);
    expect(computeRetryDelayMs(1, () => 1)).toBe(1_000);

    expect(computeRetryDelayMs(2, () => 0.5)).toBe(1_000);
    expect(computeRetryDelayMs(3, () => 0.5)).toBe(2_000);
    expect(computeRetryDelayMs(4, () => 0.5)).toBe(4_000);
    expect(computeRetryDelayMs(4, () => 1)).toBe(8_000);
  });

  it("rejects attempts that have no retry delay", () => {
    expect(() => computeRetryDelayMs(0, () => 0)).toThrow(RangeError);
    expect(() => computeRetryDelayMs(5, () => 0)).toThrow(RangeError);
  });
});
