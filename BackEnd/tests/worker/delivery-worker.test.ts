import { createHmac, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import {
  startDeliveryWorker,
  type RunningDeliveryWorker,
} from "../../src/worker/delivery-worker";
import { testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const RAW_PAYLOAD = '{ "hello" : "world", "count": 2 }';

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

async function startWorker(
  options: {
    requestTimeoutMs?: number;
    retryRandom?: () => number;
  } = {},
): Promise<RunningDeliveryWorker> {
  return startDeliveryWorker({
    prisma,
    redisUrl: testRedisUrl,
    secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
    concurrency: 2,
    ...(options.requestTimeoutMs === undefined
      ? {}
      : { requestTimeoutMs: options.requestTimeoutMs }),
    ...(options.retryRandom === undefined
      ? {}
      : { retryRandom: options.retryRandom }),
    ssrf: PERMISSIVE_SSRF,
  });
}

async function createDeliveryFixture(url: string) {
  const user = await prisma.user.create({
    data: { email: "worker@example.com" },
  });

  const signingSecret = generateSigningSecret();
  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url,
      eventTypes: ["order.created"],
      signingSecretCiphertext: encryptSigningSecret(
        signingSecret,
        TEST_SECRET_ENCRYPTION_KEY,
      ),
    },
  });

  const event = await prisma.event.create({
    data: {
      userId: user.id,
      type: "order.created",
      payload: { hello: "world", count: 2 },
      rawPayload: RAW_PAYLOAD,
      deliveries: { create: { endpointId: endpoint.id } },
    },
    include: { deliveries: true },
  });

  const delivery = event.deliveries[0];

  if (delivery === undefined) {
    throw new Error("The fixture did not create a delivery");
  }

  return { user, endpoint, event, delivery, signingSecret };
}

async function waitFor<T>(
  probe: () => Promise<T | null>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const value = await probe();

    if (value !== null) {
      return value;
    }

    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the worker result");
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("delivery worker", () => {
  it("delivers a pending job and records a successful attempt", async () => {
    const received: {
      body?: string;
      eventId?: string;
      timestamp?: string;
      signature?: string;
    } = {};

    const receiver = await startHttpReceiver(async (request, response) => {
      received.body = await readRequestBody(request);
      received.eventId = String(request.headers["x-webhook-event-id"] ?? "");
      received.timestamp = String(request.headers["x-webhook-timestamp"] ?? "");
      received.signature = String(request.headers["x-webhook-signature"] ?? "");
      response.writeHead(201, { "Content-Type": "text/plain" });
      response.end("accepted");
    });

    const worker = await startWorker();

    try {
      const { event, delivery, signingSecret } = await createDeliveryFixture(
        receiver.url,
      );

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        }),
      );

      expect(received.body).toBe(RAW_PAYLOAD);
      expect(received.eventId).toBe(event.id);
      expect(received.timestamp).toMatch(/^\d+$/);
      expect(received.signature).toBe(
        createHmac("sha256", Buffer.from(signingSecret, "utf8"))
          .update(`${received.timestamp}.${received.body}`, "utf8")
          .digest("hex"),
      );
      expect(attempt).toMatchObject({
        deliveryId: delivery.id,
        attemptNumber: 1,
        statusCode: 201,
        responseBody: "accepted",
        error: null,
        errorCode: null,
        classification: "success",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });
    } finally {
      await worker.close();
      await receiver.close();
    }
  });

  it("schedules the same delayed job after a retryable failure", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("boom");
    });

    // Force the largest first retry delay so the delayed job is observable
    // before the worker picks it up again.
    const worker = await startWorker({ retryRandom: () => 1 });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        }),
      );

      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 500,
        responseBody: "boom",
        error: null,
        errorCode: null,
        classification: "retryable",
      });

      const pendingRetry = await prisma.delivery.findUniqueOrThrow({
        where: { id: delivery.id },
        select: { status: true, attemptCount: true, nextAttemptAt: true },
      });

      expect(pendingRetry.status).toBe("retrying");
      expect(pendingRetry.attemptCount).toBe(1);
      expect(pendingRetry.nextAttemptAt).not.toBeNull();
      expect(pendingRetry.nextAttemptAt!.getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect(pendingRetry.nextAttemptAt!.getTime()).toBeLessThanOrEqual(
        Date.now() + 1_000,
      );

      const job = await deliveryQueue.queue.getJob(delivery.id);

      expect(job?.id).toBe(delivery.id);
      await expect(job!.getState()).resolves.toBe("delayed");
    } finally {
      await worker.close();
      await receiver.close();
    }
  });

  it("exhausts five attempts and marks the delivery failed", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(503, { "Content-Type": "text/plain" });
      response.end("unavailable");
    });

    // Zero jitter keeps the full retry cycle fast while still exercising the
    // 1s/2s/4s/8s delay slots.
    const worker = await startWorker({ retryRandom: () => 0 });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempts = await waitFor(
        async () => {
          const rows = await prisma.deliveryAttempt.findMany({
            where: { deliveryId: delivery.id },
            orderBy: { attemptNumber: "asc" },
          });

          return rows.length === 5 ? rows : null;
        },
        20_000,
      );

      expect(attempts.map((row) => row.attemptNumber)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      expect(attempts.map((row) => row.classification)).toEqual([
        "retryable",
        "retryable",
        "retryable",
        "retryable",
        "retryable",
      ]);

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true, nextAttemptAt: true },
        }),
      ).resolves.toEqual({
        status: "failed",
        attemptCount: 5,
        nextAttemptAt: null,
      });
    } finally {
      await worker.close();
      await receiver.close();
    }
  });

  it("records a terminal client error", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("missing");
    });

    const worker = await startWorker();

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        }),
      );

      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 404,
        responseBody: "missing",
        classification: "terminal",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: "failed" });
    } finally {
      await worker.close();
      await receiver.close();
    }
  });

  it("records a timeout as a retryable failure", async () => {
    const receiver = await startHttpReceiver(() => {
      // Intentionally never respond.
    });

    const worker = await startWorker({
      requestTimeoutMs: 75,
      retryRandom: () => 1,
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        }),
      );

      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: null,
        responseBody: null,
        error: "Request timed out after 75 ms",
        errorCode: "timeout",
        classification: "retryable",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "retrying", attemptCount: 1 });
    } finally {
      await worker.close();
      await receiver.close();
    }
  });

  it("completes a job whose delivery no longer exists without recording an attempt", async () => {
    const worker = await startWorker();

    try {
      const completed = new Promise<void>((resolve) => {
        worker.worker.once("completed", () => resolve());
      });

      await deliveryQueue.enqueueDelivery(randomUUID());
      await completed;

      await expect(prisma.deliveryAttempt.count()).resolves.toBe(0);
    } finally {
      await worker.close();
    }
  });
});
