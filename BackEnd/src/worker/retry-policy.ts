/**
 * D10/D26 retry policy. BullMQ owns the delay, but the shape of that delay
 * lives here so the processor and tests cannot disagree about it.
 */

/** D10/D26: the initial attempt plus four retries, numbered 1 through 5. */
export const MAX_DELIVERY_ATTEMPTS = 5;

/**
 * D26: base delay after each failed attempt. The index is the failed attempt
 * number minus one, so attempt 1 waits up to 1s, attempt 4 up to 8s.
 */
export const RETRY_BASE_DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

/**
 * Full jitter (D26): the delay is uniform between 0 and the base delay.
 * `random` is injectable so tests can pin the schedule; production passes
 * `Math.random`.
 */
export function computeRetryDelayMs(
  failedAttempt: number,
  random: () => number = Math.random,
): number {
  const baseDelay = RETRY_BASE_DELAYS_MS[failedAttempt - 1];

  if (baseDelay === undefined) {
    throw new RangeError(
      `Attempt ${failedAttempt} has no retry delay (max is ${MAX_DELIVERY_ATTEMPTS})`,
    );
  }

  return Math.floor(random() * baseDelay);
}
