import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { provisionUserWithApiKey } from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime, type RunningRuntime } from "../../src/runtime";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const BOOTSTRAP_API_KEY = "b".repeat(43);
const RAW_PAYLOAD = '{"hello":"world"}';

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

function testConfig() {
  return loadConfig({
    DATABASE_URL: testDatabaseUrl,
    REDIS_URL: testRedisUrl,
    SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    BOOTSTRAP_API_KEY,
    PORT: "0",
    PROCESS_ROLE: "all",
    ALLOW_INSECURE_HTTP: "true",
  });
}

async function waitForDelivery(
  deliveryId: string,
  predicate: (delivery: { status: string; attemptCount: number }) => boolean,
  timeoutMs = 10_000,
) {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const delivery = await prisma.delivery.findUniqueOrThrow({
      where: { id: deliveryId },
      select: { status: true, attemptCount: true },
    });

    if (predicate(delivery)) {
      return delivery;
    }

    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for delivery ${deliveryId}; last status was ${delivery.status}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("manual retry", () => {
  it("retries a failed delivery to success while the original stays for audit", async () => {
    const received: { eventId?: string; body?: string } = {};
    const receiver = await startHttpReceiver(async (request, response) => {
      console.log("receiver hit", request.url);
      received.eventId = String(request.headers["x-webhook-event-id"] ?? "");
      received.body = await readRequestBody(request);
      console.log("receiver body read");
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    let runtime: RunningRuntime | undefined;
    const config = testConfig();

    try {
      runtime = await startRuntime(config, { ssrf: PERMISSIVE_SSRF });

      if (runtime.server === undefined || runtime.worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and the worker");
      }

      const server = runtime.server;
      runtime.worker.worker.on("active", (job) =>
        console.log("worker active", job?.id),
      );
      runtime.worker.worker.on("completed", (job) =>
        console.log("worker completed", job?.id),
      );
      runtime.worker.worker.on("failed", (job, error) =>
        console.log("worker failed", job?.id, error.message),
      );
      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `manual-retry-${randomUUID()}@example.com`,
      });

      const endpoint = await prisma.endpoint.create({
        data: {
          userId: provisioned.user.id,
          url: receiver.url,
          eventTypes: ["order.created"],
          signingSecretCiphertext: encryptSigningSecret(
            generateSigningSecret(),
            config.secretEncryptionKey,
          ),
        },
      });
      const event = await prisma.event.create({
        data: {
          userId: provisioned.user.id,
          type: "order.created",
          payload: { hello: "world" },
          rawPayload: RAW_PAYLOAD,
        },
      });

      const original = await prisma.delivery.create({
        data: {
          eventId: event.id,
          endpointId: endpoint.id,
          status: "failed",
          attemptCount: 5,
          attempts: {
            create: [1, 2, 3, 4, 5].map((attemptNumber) => ({
              attemptNumber,
              statusCode: 503,
              responseBody: "unavailable",
              error: null,
              errorCode: null,
              classification: "retryable",
            })),
          },
        },
      });

      const baseUrl = `http://127.0.0.1:${server.port}`;
      const retryResponse = await fetch(
        `${baseUrl}/api/v1/deliveries/${original.id}/retry`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          },
        },
      );

      expect(retryResponse.status).toBe(201);

      const retryBody = (await retryResponse.json()) as {
        delivery_id: string;
      };

      expect(retryBody.delivery_id).not.toBe(original.id);

      const queuedJob = await server.deliveryQueue.queue.getJob(
        retryBody.delivery_id,
      );
      expect(queuedJob).toBeDefined();
      console.log(
        "retry job state:",
        await server.deliveryQueue.queue.getJobState(retryBody.delivery_id),
      );

      await expect(
        waitForDelivery(
          retryBody.delivery_id,
          (delivery) => delivery.status === "success",
        ),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });

      expect(received).toEqual({
        eventId: event.id,
        body: RAW_PAYLOAD,
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: original.id },
          select: {
            status: true,
            attemptCount: true,
            _count: { select: { attempts: true } },
          },
        }),
      ).resolves.toEqual({
        status: "failed",
        attemptCount: 5,
        _count: { attempts: 5 },
      });

      const retryDetail = await fetch(
        `${baseUrl}/api/v1/deliveries/${retryBody.delivery_id}`,
        {
          headers: {
            Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          },
        },
      );

      expect(retryDetail.status).toBe(200);
      await expect(retryDetail.json()).resolves.toMatchObject({
        id: retryBody.delivery_id,
        event_id: event.id,
        endpoint_id: endpoint.id,
        status: "success",
        attempt_count: 1,
      });
    } finally {
      try {
        await runtime?.close();
      } finally {
        await receiver.close();
      }
    }
  });
});
