import { randomBytes, randomUUID } from "node:crypto";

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
  requestTimeoutMs?: number,
): Promise<RunningDeliveryWorker> {
  return startDeliveryWorker({
    prisma,
    redisUrl: testRedisUrl,
    concurrency: 2,
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
  });
}

async function createDeliveryFixture(url: string) {
  const user = await prisma.user.create({
    data: { email: "worker@example.com" },
  });

  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url,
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

  return { user, endpoint, event, delivery };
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
    const received: { body?: string; eventId?: string } = {};

    const receiver = await startHttpReceiver(async (request, response) => {
      received.body = await readRequestBody(request);
      received.eventId = String(request.headers["x-webhook-event-id"] ?? "");
      response.writeHead(201, { "Content-Type": "text/plain" });
      response.end("accepted");
    });

    const worker = await startWorker();

    try {
      const { event, delivery } = await createDeliveryFixture(receiver.url);

      await deliveryQueue.enqueueDelivery(delivery.id);

      const attempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        }),
      );

      expect(received.body).toBe(RAW_PAYLOAD);
      expect(received.eventId).toBe(event.id);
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

  it("records a retryable failure and marks the delivery failed", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("boom");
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
        statusCode: 500,
        responseBody: "boom",
        error: null,
        errorCode: null,
        classification: "retryable",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "failed", attemptCount: 1 });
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

    const worker = await startWorker(75);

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
      ).resolves.toEqual({ status: "failed", attemptCount: 1 });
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
