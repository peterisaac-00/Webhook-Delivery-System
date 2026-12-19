/**
 * Runs every shutdown step even if an earlier one fails, then rethrows the
 * first failure. This keeps a failed close from skipping cleanup of the
 * remaining resources.
 */
export async function runShutdownSteps(
  steps: ReadonlyArray<() => Promise<void> | void>,
): Promise<void> {
  let failure: { error: unknown } | undefined;

  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failure ??= { error };
    }
  }

  if (failure !== undefined) {
    throw failure.error;
  }
}

/**
 * Starts all shutdown steps immediately and waits for every one to settle.
 * Used when independent drains (HTTP requests, active jobs, sweeper pass)
 * should overlap instead of running one after another.
 */
export async function runShutdownStepsConcurrently(
  steps: ReadonlyArray<() => Promise<void> | void>,
): Promise<void> {
  const results = await Promise.allSettled(
    steps.map((step) => Promise.resolve().then(step)),
  );
  const rejected = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  if (rejected !== undefined) {
    throw rejected.reason;
  }
}
