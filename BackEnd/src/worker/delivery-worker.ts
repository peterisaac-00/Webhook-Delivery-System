import { Worker } from "bullmq";

import type { PrismaClient } from "../generated/prisma/client.js";
import {
  DELIVERY_QUEUE_NAME,
  type DeliveryJobData,
} from "../queue/delivery-queue.js";
import { redactSecrets } from "../security/redaction.js";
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
  });

  const worker = new Worker<DeliveryJobData>(DELIVERY_QUEUE_NAME, processor, {
    connection: { url: options.redisUrl, maxRetriesPerRequest: null },
    concurrency: options.concurrency,
  });

  // Without listeners these EventEmitter errors would be unhandled. Structured
  // Pino logging with job/event/delivery IDs arrives in M5.1.
  worker.on("error", (error) => {
    console.error(redactSecrets(`Delivery worker error: ${error.message}`));
  });

  worker.on("failed", (job, error) => {
    console.error(
      redactSecrets(
        `Delivery job ${job?.id ?? "unknown"} failed: ${error.message}`,
      ),
    );
  });

  try {
    await worker.waitUntilReady();
  } catch (error) {
    await worker.close().catch(() => undefined);
    throw error;
  }

  let closed = false;

  return {
    worker,
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      await worker.close();
    },
  };
}
