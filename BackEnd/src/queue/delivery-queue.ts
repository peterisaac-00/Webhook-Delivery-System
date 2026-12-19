import { Queue } from "bullmq";
import type { Logger } from "pino";

import { defaultLogger } from "../logging/logger.js";

/**
 * D15: one BullMQ job represents one delivery. The deterministic `jobId` keeps
 * duplicate enqueue attempts collapsed, and terminal jobs are removed so the
 * same id can be re-added after a crash.
 */
export const DELIVERY_QUEUE_NAME = "webhook-deliveries";
export const DELIVERY_JOB_NAME = "deliver";
/** Bounds the startup readiness wait so a broken Redis cannot hang boot. */
export const DELIVERY_QUEUE_READY_TIMEOUT_MS = 5_000;

export interface DeliveryJobData {
  deliveryId: string;
}

/**
 * The narrow contract the ingestion handler needs. Tests can supply a failing
 * enqueuer to prove D15's "queue failure never fails ingestion" rule.
 */
export interface DeliveryEnqueuer {
  enqueueDelivery(deliveryId: string): Promise<void>;
}

export class DeliveryQueue implements DeliveryEnqueuer {
  readonly queue: Queue<DeliveryJobData>;

  constructor(redisUrl: string, logger: Logger = defaultLogger) {
    this.queue = new Queue<DeliveryJobData>(DELIVERY_QUEUE_NAME, {
      connection: { url: redisUrl, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        removeOnComplete: true,
        removeOnFail: true,
      },
    });

    // Queue commands reject on failure; this listener keeps ioredis from
    // emitting an unhandled EventEmitter error and records it as JSON (D19).
    this.queue.on("error", (error) => {
      logger.error({ err: error, component: "delivery_queue" }, "Queue error");
    });
  }

  async enqueueDelivery(deliveryId: string): Promise<void> {
    await this.queue.add(
      DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId },
    );
  }

  /**
   * Fails startup early when Redis cannot serve the queue. BullMQ reconnects
   * indefinitely by design, so bound the readiness wait instead of hanging.
   */
  async waitUntilReady(
    timeoutMs = DELIVERY_QUEUE_READY_TIMEOUT_MS,
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;

    try {
      await Promise.race([
        this.queue.waitUntilReady(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new Error(`Delivery queue did not become ready within ${timeoutMs}ms`),
            );
          }, timeoutMs);
          timer.unref();
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  /** Test helper: removes every job so each test starts from a clean queue. */
  async clear(): Promise<void> {
    await this.queue.obliterate({ force: true });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function createDeliveryQueue(
  redisUrl: string,
  logger: Logger = defaultLogger,
): DeliveryQueue {
  return new DeliveryQueue(redisUrl, logger);
}
