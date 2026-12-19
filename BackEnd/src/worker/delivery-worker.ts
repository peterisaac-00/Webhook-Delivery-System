import { Worker } from "bullmq";
import type { Logger } from "pino";

import type { PrismaClient } from "../generated/prisma/client.js";
import { defaultLogger } from "../logging/logger.js";
import {
  DELIVERY_QUEUE_NAME,
  type DeliveryJobData,
} from "../queue/delivery-queue.js";
import type { SsrfOptions } from "../security/ssrf.js";
import { createDeliveryProcessor } from "./delivery-processor.js";

export interface StartDeliveryWorkerOptions {
  prisma: PrismaClient;
  redisUrl: string;
  /** D4: AES-256-GCM master key; only the worker decrypts endpoint secrets. */
  secretEncryptionKey: Buffer;
  /** D32: BullMQ worker concurrency, validated by startup config. */
  concurrency: number;
  /** Override for tests; production always uses the 10-second default. */
  requestTimeoutMs?: number;
  /** Override for tests; production uses Math.random for full jitter (D26). */
  retryRandom?: () => number;
  /** Test seam for deterministic resolution/classification. */
  ssrf?: SsrfOptions;
  /** D19 structured logger; runtime injects the process logger. */
  logger?: Logger;
}

export interface RunningDeliveryWorker {
  worker: Worker<DeliveryJobData>;
  close(): Promise<void>;
}

/**
 * Creates the BullMQ consumer for the delivery queue. A worker connection must
 * allow unlimited blocking retries, unlike the API producer connection.
 */
export async function startDeliveryWorker(
  options: StartDeliveryWorkerOptions,
): Promise<RunningDeliveryWorker> {
  const logger = options.logger ?? defaultLogger;
  const processor = createDeliveryProcessor({
    prisma: options.prisma,
    secretEncryptionKey: options.secretEncryptionKey,
    ...(options.requestTimeoutMs === undefined
      ? {}
      : { requestTimeoutMs: options.requestTimeoutMs }),
    ...(options.retryRandom === undefined
      ? {}
      : { retryRandom: options.retryRandom }),
    ...(options.ssrf === undefined ? {} : { ssrf: options.ssrf }),
    logger,
  });

  const worker = new Worker<DeliveryJobData>(DELIVERY_QUEUE_NAME, processor, {
    connection: { url: options.redisUrl, maxRetriesPerRequest: null },
    concurrency: options.concurrency,
  });

  // Without listeners these EventEmitter errors would be unhandled. D19 logs
  // them as structured JSON with job/delivery identifiers and redaction.
  worker.on("error", (error) => {
    logger.error({ err: error, component: "delivery_worker" }, "Worker error");
  });

  worker.on("failed", (job, error) => {
    logger.error(
      {
        err: error,
        job_id: job?.id,
        delivery_id: job?.data?.deliveryId,
        component: "delivery_worker",
      },
      "Delivery job failed",
    );
  });

  try {
    await worker.waitUntilReady();
  } catch (error) {
    await worker.close().catch(() => undefined);
    throw error;
  }

  let closing: Promise<void> | undefined;

  return {
    worker,
    close() {
      // BullMQ's non-forced close stops fetching new jobs and waits for active
      // jobs to finish before closing its Redis connections.
      closing ??= worker.close();
      return closing;
    },
  };
}
