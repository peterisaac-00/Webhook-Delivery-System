import { randomUUID } from "node:crypto";

import type { Logger } from "pino";

import type { PrismaClient } from "../generated/prisma/client.js";
import { defaultLogger } from "../logging/logger.js";
import {
  DELIVERY_JOB_NAME,
  type DeliveryJobData,
} from "../queue/delivery-queue.js";
import { MAX_DELIVERY_ATTEMPTS } from "./retry-policy.js";

/** D15: the sweeper wakes every 60 seconds. */
export const DELIVERY_SWEEP_INTERVAL_MS = 60_000;
/** D15: only rows whose `updated_at` is older than 60 seconds are candidates. */
export const DELIVERY_SWEEP_STALE_AFTER_MS = 60_000;

/**
 * D15: these BullMQ states prove that a job already exists. A paused queue
 * leaves jobs in `waiting`, so a paused queue suppresses duplication too.
 */
export const EXISTING_DELIVERY_JOB_STATES: ReadonlySet<string> = new Set([
  "waiting",
  "delayed",
  "active",
  "prioritized",
  "waiting-children",
]);

/** The narrow BullMQ surface the sweeper needs, so tests can substitute a fake. */
export interface SweeperJob {
  getState(): Promise<string>;
  remove(): Promise<void>;
}

export interface SweeperQueue {
  getJob(jobId: string): Promise<SweeperJob | null | undefined>;
  add(
    name: string,
    data: DeliveryJobData,
    options: { jobId: string; delay?: number },
  ): Promise<unknown>;
}

export interface DeliverySweepOptions {
  prisma: PrismaClient;
  queue: SweeperQueue;
  /** Override for tests; production uses the D15 value. */
  staleAfterMs?: number;
  /** D19 structured logger; runtime injects the process logger. */
  logger?: Logger;
  /** Generated per pass so every log line of one sweep shares an ID. */
  sweepId?: string;
}

export interface DeliverySweepResult {
  /** Eligible rows found by the database selection. */
  scanned: number;
  /** Jobs added or replaced because no live job existed. */
  enqueued: number;
}

interface StaleDeliveryRow {
  id: string;
  next_attempt_at: Date | null;
}

async function findStaleDeliveries(
  prisma: PrismaClient,
  staleAfterMs: number,
): Promise<StaleDeliveryRow[]> {
  return prisma.$queryRaw<StaleDeliveryRow[]>`
    SELECT "id", "next_attempt_at"
    FROM "deliveries"
    WHERE "status" IN ('pending', 'retrying')
      AND "attempt_count" < ${MAX_DELIVERY_ATTEMPTS}
      AND "updated_at" < now() - (${staleAfterMs} * interval '1 millisecond')
      AND ("claim_expires_at" IS NULL OR "claim_expires_at" <= now())
    ORDER BY "updated_at" ASC
  `;
}

function enqueueOptions(
  deliveryId: string,
  nextAttemptAt: Date | null,
): { jobId: string; delay?: number } {
  if (nextAttemptAt === null) {
    return { jobId: deliveryId };
  }

  const delay = nextAttemptAt.getTime() - Date.now();

  // A future next_attempt_at preserves the backoff; a due one enqueues now.
  return delay > 0
    ? { jobId: deliveryId, delay }
    : { jobId: deliveryId };
}

/**
 * One D15 sweep pass: recover `pending`/`retrying` deliveries whose job is
 * missing or terminal. A terminal job record is removed before the same
 * `jobId` is added again, so the deterministic id still prevents duplicates.
 */
export async function runDeliverySweep(
  options: DeliverySweepOptions,
): Promise<DeliverySweepResult> {
  const logger = options.logger ?? defaultLogger;
  const sweepId = options.sweepId ?? randomUUID();
  const sweepLog = logger.child({ sweep_id: sweepId });
  const staleAfterMs =
    options.staleAfterMs ?? DELIVERY_SWEEP_STALE_AFTER_MS;
  const staleDeliveries = await findStaleDeliveries(
    options.prisma,
    staleAfterMs,
  );
  let enqueued = 0;

  for (const delivery of staleDeliveries) {
    const job = await options.queue.getJob(delivery.id);

    if (job !== null && job !== undefined) {
      const state = await job.getState();

      if (EXISTING_DELIVERY_JOB_STATES.has(state)) {
        continue;
      }

      // D15: completed/failed/unknown records must be removed so the same
      // jobId can be added again. If another process already moved the job,
      // the add below collapses under the deterministic id.
      try {
        await job.remove();
      } catch (error) {
        // Fall through: adding with the same jobId is still idempotent.
        sweepLog.debug(
          { delivery_id: delivery.id, err: error },
          "Stale job record removal failed; re-add remains idempotent",
        );
      }
    }

    const jobOptions = enqueueOptions(delivery.id, delivery.next_attempt_at);

    await options.queue.add(
      DELIVERY_JOB_NAME,
      { deliveryId: delivery.id },
      jobOptions,
    );
    enqueued += 1;
    sweepLog.info(
      {
        delivery_id: delivery.id,
        job_id: delivery.id,
        delay_ms: jobOptions.delay ?? 0,
      },
      "Stale delivery re-enqueued",
    );
  }

  if (enqueued > 0) {
    sweepLog.info(
      { scanned: staleDeliveries.length, enqueued },
      "Delivery sweep completed",
    );
  } else if (staleDeliveries.length > 0) {
    sweepLog.debug(
      { scanned: staleDeliveries.length, enqueued },
      "Delivery sweep found no missing jobs",
    );
  }

  return { scanned: staleDeliveries.length, enqueued };
}

export interface StartDeliverySweeperOptions extends DeliverySweepOptions {
  /** Override for tests; production uses the D15 60-second interval. */
  intervalMs?: number;
}

export interface RunningDeliverySweeper {
  /** Runs one pass now; used by tests and available for operators. */
  runOnce(): Promise<DeliverySweepResult>;
  close(): Promise<void>;
}

/**
 * D15: starts the periodic recovery loop. Overlapping passes are skipped, and
 * an in-flight pass is allowed to finish before `close()` resolves. The timer
 * is unref'd so it never keeps a process alive by itself.
 */
export function startDeliverySweeper(
  options: StartDeliverySweeperOptions,
): RunningDeliverySweeper {
  const intervalMs = options.intervalMs ?? DELIVERY_SWEEP_INTERVAL_MS;
  const logger = options.logger ?? defaultLogger;
  let inFlight: Promise<DeliverySweepResult> | undefined;
  let lastSweepId: string | undefined;
  let closed = false;

  const runOnce = (): Promise<DeliverySweepResult> => {
    if (inFlight !== undefined) {
      return inFlight;
    }

    const sweepId = randomUUID();
    lastSweepId = sweepId;
    const pass = runDeliverySweep({ ...options, logger, sweepId }).finally(
      () => {
        if (inFlight === pass) {
          inFlight = undefined;
        }
      },
    );
    inFlight = pass;
    return pass;
  };

  const timer = setInterval(() => {
    if (closed) {
      return;
    }

    runOnce().catch((error: unknown) => {
      logger.error(
        { sweep_id: lastSweepId, err: error },
        "Delivery sweep failed",
      );
    });
  }, intervalMs);
  timer.unref();

  return {
    runOnce,
    async close() {
      closed = true;
      clearInterval(timer);
      await inFlight?.catch(() => undefined);
    },
  };
}
