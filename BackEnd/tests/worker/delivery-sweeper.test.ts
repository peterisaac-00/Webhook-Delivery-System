import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import {
  DELIVERY_JOB_NAME,
  DeliveryQueue,
} from "../../src/queue/delivery-queue";
import { testRedisUrl } from "../setup/env";
import {
  runDeliverySweep,
  startDeliverySweeper,
  type SweeperQueue,
} from "../../src/worker/delivery-sweeper";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);

interface DeliveryOverrides {
  status?: string;
  attemptCount?: number;
  claimToken?: string | null;
  claimExpiresAt?: Date | null;
  nextAttemptAt?: Date | null;
}

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(async () => {
  await truncateAll();
  await deliveryQueue.clear();
});

afterAll(async () => {
  await deliveryQueue.close();
  await prisma.$disconnect();
});

async function createDeliveryFixture(
  overrides: DeliveryOverrides = {},
): Promise<{ deliveryId: string }> {
  const user = await prisma.user.create({
    data: { email: `sweeper-${randomUUID()}@example.com` },
  });

  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url: "https://example.com/webhooks",
      eventTypes: ["order.created"],
      signingSecretCiphertext: encryptSigningSecret(
        generateSigningSecret(),
        randomBytes(32),
      ),
    },
  });

  const event = await prisma.event.create({
    data: {
      userId: user.id,
      type: "order.created",
      payload: { hello: "world" },
      rawPayload: '{"hello":"world"}',
    },
  });

  const delivery = await prisma.delivery.create({
    data: {
      eventId: event.id,
      endpointId: endpoint.id,
      status: overrides.status ?? "pending",
      attemptCount: overrides.attemptCount ?? 0,
      claimToken: overrides.claimToken ?? null,
      claimExpiresAt: overrides.claimExpiresAt ?? null,
      nextAttemptAt: overrides.nextAttemptAt ?? null,
    },
  });

  return { deliveryId: delivery.id };
}

/** D15 selects on `updated_at`; Prisma would overwrite it, so use raw SQL. */
async function ageDelivery(deliveryId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "deliveries"
    SET "updated_at" = now() - interval '2 minutes'
    WHERE "id" = ${deliveryId}::uuid
  `;
}

function fakeQueue(getJobResult: () => Promise<SweeperJob | null | undefined>): {
  queue: SweeperQueue;
  add: ReturnType<typeof vi.fn>;
} {
  const add = vi.fn(async () => undefined);
  const queue: SweeperQueue = {
    getJob: getJobResult,
    add,
  };

  return { queue, add };
}

function jobInState(state: string): {
  job: SweeperJob;
  remove: ReturnType<typeof vi.fn>;
} {
  const remove = vi.fn(async () => undefined);
  return {
    job: {
      getState: async () => state,
      remove,
    },
    remove,
  };
}

describe("delivery sweeper", () => {
  it("re-enqueues a stale delivery whose job is missing", async () => {
    const { deliveryId } = await createDeliveryFixture();
    await ageDelivery(deliveryId);

    await expect(deliveryQueue.queue.getJob(deliveryId)).resolves.toBeUndefined();

    const result = await runDeliverySweep({
      prisma,
      queue: deliveryQueue.queue,
    });

    expect(result).toEqual({ scanned: 1, enqueued: 1 });

    const job = await deliveryQueue.queue.getJob(deliveryId);

    expect(job?.id).toBe(deliveryId);
    await expect(job!.getState()).resolves.toBe("waiting");
  });

  it("adds a job when BullMQ reports no record for the delivery", async () => {
    const { deliveryId } = await createDeliveryFixture();
    await ageDelivery(deliveryId);
    const { queue, add } = fakeQueue(async () => null);

    const result = await runDeliverySweep({ prisma, queue });

    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    expect(add).toHaveBeenCalledWith(
      DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId },
    );
  });

  it.each([
    "waiting",
    "delayed",
    "active",
    "prioritized",
    "waiting-children",
  ])("does not duplicate a job in the %s state", async (state) => {
    const { deliveryId } = await createDeliveryFixture();
    await ageDelivery(deliveryId);
    const { job, remove } = jobInState(state);
    const { queue, add } = fakeQueue(async () => job);

    const result = await runDeliverySweep({ prisma, queue });

    expect(result).toEqual({ scanned: 1, enqueued: 0 });
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it.each(["completed", "failed", "unknown"])(
    "removes a terminal or unknown job in the %s state and re-adds it",
    async (state) => {
      const { deliveryId } = await createDeliveryFixture();
      await ageDelivery(deliveryId);
      const { job, remove } = jobInState(state);
      const { queue, add } = fakeQueue(async () => job);

      const result = await runDeliverySweep({ prisma, queue });

      expect(result).toEqual({ scanned: 1, enqueued: 1 });
      expect(remove).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledWith(
        DELIVERY_JOB_NAME,
        { deliveryId },
        { jobId: deliveryId },
      );
    },
  );

  it("skips a delivery whose claim lease is still live", async () => {
    const { deliveryId } = await createDeliveryFixture({
      claimToken: "other-worker",
      claimExpiresAt: new Date(Date.now() + 30_000),
    });
    await ageDelivery(deliveryId);
    const { queue, add } = fakeQueue(async () => null);

    const result = await runDeliverySweep({ prisma, queue });

    expect(result).toEqual({ scanned: 0, enqueued: 0 });
    expect(add).not.toHaveBeenCalled();
  });

  it("re-adds a future retry with its remaining backoff delay", async () => {
    const { deliveryId } = await createDeliveryFixture({
      status: "retrying",
      attemptCount: 1,
      nextAttemptAt: new Date(Date.now() + 30_000),
    });
    await ageDelivery(deliveryId);
    const { queue, add } = fakeQueue(async () => null);

    const result = await runDeliverySweep({ prisma, queue });

    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    const options = add.mock.calls[0]?.[2] as { delay?: number } | undefined;

    expect(options?.delay).toBeGreaterThan(0);
    expect(options?.delay).toBeLessThanOrEqual(30_000);
  });

  it("enqueues immediately when the backoff is already due", async () => {
    const { deliveryId } = await createDeliveryFixture({
      status: "retrying",
      attemptCount: 1,
      nextAttemptAt: new Date(Date.now() - 1_000),
    });
    await ageDelivery(deliveryId);
    const { queue, add } = fakeQueue(async () => null);

    await runDeliverySweep({ prisma, queue });

    expect(add).toHaveBeenCalledWith(
      DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId },
    );
  });

  it("ignores terminal, exhausted, and recently updated deliveries", async () => {
    const failed = await createDeliveryFixture({
      status: "failed",
      attemptCount: 5,
    });
    const success = await createDeliveryFixture({
      status: "success",
      attemptCount: 1,
    });
    const exhausted = await createDeliveryFixture({
      status: "retrying",
      attemptCount: 5,
    });
    await createDeliveryFixture(); // recent, still pending

    await ageDelivery(failed.deliveryId);
    await ageDelivery(success.deliveryId);
    await ageDelivery(exhausted.deliveryId);

    const { queue, add } = fakeQueue(async () => null);

    const result = await runDeliverySweep({ prisma, queue });

    expect(result).toEqual({ scanned: 0, enqueued: 0 });
    expect(add).not.toHaveBeenCalled();
  });

  it("does not duplicate an existing delayed retry job", async () => {
    const { deliveryId } = await createDeliveryFixture({
      status: "retrying",
      attemptCount: 1,
      nextAttemptAt: new Date(Date.now() + 30_000),
    });
    await deliveryQueue.queue.add(
      DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId, delay: 30_000 },
    );
    await ageDelivery(deliveryId);

    const result = await runDeliverySweep({
      prisma,
      queue: deliveryQueue.queue,
    });

    expect(result).toEqual({ scanned: 1, enqueued: 0 });

    const delayed = await deliveryQueue.queue.getJobs(["delayed"]);

    expect(delayed.filter((job) => job.id === deliveryId)).toHaveLength(1);
  });

  it("recovers lost jobs on the periodic loop and stops after close", async () => {
    const { deliveryId } = await createDeliveryFixture();
    await ageDelivery(deliveryId);

    const sweeper = startDeliverySweeper({
      prisma,
      queue: deliveryQueue.queue,
      intervalMs: 25,
    });

    try {
      const deadline = Date.now() + 5_000;

      for (;;) {
        const job = await deliveryQueue.queue.getJob(deliveryId);

        if (job !== null && job !== undefined) {
          expect(job.id).toBe(deliveryId);
          break;
        }

        if (Date.now() >= deadline) {
          throw new Error("Timed out waiting for the sweeper to re-enqueue");
        }

        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    } finally {
      await sweeper.close();
    }

    await expect(sweeper.close()).resolves.toBeUndefined();
  });
});
