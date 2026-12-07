import { DelayedError, type Job } from "bullmq";
import { describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../../src/generated/prisma/client";
import type { DeliveryJobData } from "../../src/queue/delivery-queue";
import { createDeliveryProcessor } from "../../src/worker/delivery-processor";
import { startHttpReceiver } from "../support/http-receiver";

const DELIVERY_ID = "6f1d1f3e-6f5a-4c2e-8d1b-2f7f3a9c0b11";

function createFakePrisma(
  delivery: { status: string; attemptCount: number },
  endpointUrl: string,
) {
  const attemptCreate = vi.fn(async ({ data }: { data: unknown }) => data);
  const deliveryUpdate = vi.fn(async ({ data }: { data: unknown }) => data);

  const tx = {
    delivery: {
      findUnique: vi.fn(async () => ({
        status: delivery.status,
        attemptCount: delivery.attemptCount,
      })),
      update: deliveryUpdate,
    },
    deliveryAttempt: { create: attemptCreate },
  };

  const prisma = {
    delivery: {
      findUnique: vi.fn(async () => ({
        id: DELIVERY_ID,
        status: delivery.status,
        attemptCount: delivery.attemptCount,
        event: { id: "event-1", rawPayload: '{"hello":"world"}' },
        endpoint: { id: "endpoint-1", url: endpointUrl },
      })),
    },
    $transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };

  return {
    prisma: prisma as unknown as PrismaClient,
    attemptCreate,
    deliveryUpdate,
  };
}

function createFakeJob() {
  const moveToDelayed = vi.fn(async () => undefined);
  const job = {
    id: DELIVERY_ID,
    data: { deliveryId: DELIVERY_ID },
    token: "worker-token",
    moveToDelayed,
  } as unknown as Job<DeliveryJobData>;

  return { job, moveToDelayed };
}

describe("delivery processor retry scheduling", () => {
  it("moves the same job to delayed after a retryable failure", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("boom");
    });

    try {
      const { prisma, attemptCreate, deliveryUpdate } = createFakePrisma(
        { status: "pending", attemptCount: 0 },
        receiver.url,
      );
      const { job, moveToDelayed } = createFakeJob();
      const processor = createDeliveryProcessor({
        prisma,
        retryRandom: () => 1,
      });

      await expect(processor(job)).rejects.toBeInstanceOf(DelayedError);

      expect(attemptCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          attemptNumber: 1,
          statusCode: 500,
          classification: "retryable",
        }),
      });

      const update = deliveryUpdate.mock.calls[0]?.[0] as {
        data: { status: string; attemptCount: number; nextAttemptAt: Date };
      };

      expect(update.data.status).toBe("retrying");
      expect(update.data.attemptCount).toBe(1);
      expect(update.data.nextAttemptAt).toBeInstanceOf(Date);
      expect(moveToDelayed).toHaveBeenCalledTimes(1);
      expect(moveToDelayed).toHaveBeenCalledWith(
        update.data.nextAttemptAt.getTime(),
        "worker-token",
      );
    } finally {
      await receiver.close();
    }
  });

  it("marks a retryable failure on attempt 5 as failed without rescheduling", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(503, { "Content-Type": "text/plain" });
      response.end("unavailable");
    });

    try {
      const { prisma, attemptCreate, deliveryUpdate } = createFakePrisma(
        { status: "retrying", attemptCount: 4 },
        receiver.url,
      );
      const { job, moveToDelayed } = createFakeJob();
      const processor = createDeliveryProcessor({ prisma });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(attemptCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          attemptNumber: 5,
          statusCode: 503,
          classification: "retryable",
        }),
      });
      expect(deliveryUpdate).toHaveBeenCalledWith({
        where: { id: DELIVERY_ID },
        data: {
          status: "failed",
          attemptCount: 5,
          nextAttemptAt: null,
        },
      });
      expect(moveToDelayed).not.toHaveBeenCalled();
    } finally {
      await receiver.close();
    }
  });

  it("marks a terminal failure as failed without rescheduling", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("missing");
    });

    try {
      const { prisma, deliveryUpdate } = createFakePrisma(
        { status: "pending", attemptCount: 0 },
        receiver.url,
      );
      const { job, moveToDelayed } = createFakeJob();
      const processor = createDeliveryProcessor({ prisma });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(deliveryUpdate).toHaveBeenCalledWith({
        where: { id: DELIVERY_ID },
        data: { status: "failed", attemptCount: 1, nextAttemptAt: null },
      });
      expect(moveToDelayed).not.toHaveBeenCalled();
    } finally {
      await receiver.close();
    }
  });
});
