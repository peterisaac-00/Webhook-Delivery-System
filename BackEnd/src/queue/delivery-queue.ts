import { Queue } from "bullmq";

/**
 * D15: one BullMQ job represents one delivery. The deterministic `jobId` keeps
 * duplicate enqueue attempts collapsed, and terminal jobs are removed so the
 * same id can be re-added after a crash.
 */
export const DELIVERY_QUEUE_NAME = "webhook-deliveries";
export const DELIVERY_JOB_NAME = "deliver";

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

  constructor(redisUrl: string) {
    this.queue = new Queue<DeliveryJobData>(DELIVERY_QUEUE_NAME, {
      connection: { url: redisUrl, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        removeOnComplete: true,
        removeOnFail: true,
      },
    });

    // Queue commands reject on failure. Without a listener ioredis would emit
    // an unhandled EventEmitter error; structured logging arrives in M5.1.
    this.queue.on("error", () => undefined);
  }

  async enqueueDelivery(deliveryId: string): Promise<void> {
    await this.queue.add(
      DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId },
    );
  }

  /** Fails startup early when Redis cannot serve the queue. */
  async waitUntilReady(): Promise<void> {
    await this.queue.waitUntilReady();
  }

  /** Test helper: removes every job so each test starts from a clean queue. */
  async clear(): Promise<void> {
    await this.queue.obliterate({ force: true });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function createDeliveryQueue(redisUrl: string): DeliveryQueue {
  return new DeliveryQueue(redisUrl);
}
