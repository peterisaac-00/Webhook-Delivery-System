import type { IncomingMessage } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { loadConfig, type AppConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import { verifyWebhookSignature } from "../../src/deliveries/verify-signature";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startServer } from "../../src/server";
import { startDeliveryWorker } from "../../src/worker/delivery-worker";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const BOOTSTRAP_API_KEY = "b".repeat(43);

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

function testConfig(): AppConfig {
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

/**
 * Starts the real HTTP server and a real BullMQ worker against Compose
 * PostgreSQL and Redis. The worker seam pins full jitter to zero so the
 * 1s/2s/4s/8s retry schedule completes quickly without changing production
 * behavior.
 */
async function startBackend(retryRandom: () => number = () => 0) {
  const config = testConfig();
  const server = await startServer({ config, ssrf: PERMISSIVE_SSRF });

  try {
    const worker = await startDeliveryWorker({
      prisma: server.prisma,
      redisUrl: config.redisUrl,
      secretEncryptionKey: config.secretEncryptionKey,
      concurrency: 2,
      retryRandom,
      ssrf: PERMISSIVE_SSRF,
    });

    return {
      server,
      worker,
      config,
      baseUrl: `http://127.0.0.1:${server.port}`,
      async close() {
        try {
          await worker.close();
        } finally {
          await server.close();
        }
      },
    };
  } catch (error) {
    await server.close().catch(() => undefined);
    throw error;
  }
}

interface ApiResult {
  status: number;
  body: Record<string, unknown> | undefined;
}

async function apiRequest(
  baseUrl: string,
  apiKey: string,
  method: string,
  path: string,
  options: { rawBody?: string } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
  };

  if (options.rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(options.rawBody === undefined ? {} : { body: options.rawBody }),
  });
  const text = await response.text();

  return {
    status: response.status,
    body:
      text === "" ? undefined : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function createEndpoint(
  baseUrl: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ id: string; signing_secret: string; url: string }> {
  const response = await apiRequest(
    baseUrl,
    apiKey,
    "POST",
    "/api/v1/endpoints",
    { rawBody: JSON.stringify(body) },
  );

  expect(response.status).toBe(201);

  return response.body as unknown as {
    id: string;
    signing_secret: string;
    url: string;
  };
}

async function ingestEvent(
  baseUrl: string,
  apiKey: string,
  type: string,
  rawPayload: string,
): Promise<{ event_id: string; delivery_count: number }> {
  const response = await apiRequest(baseUrl, apiKey, "POST", "/api/v1/events", {
    rawBody: `{"type":${JSON.stringify(type)},"payload":${rawPayload}}`,
  });

  expect(response.status).toBe(202);

  return response.body as unknown as {
    event_id: string;
    delivery_count: number;
  };
}

async function waitFor<T>(
  probe: () => Promise<T | null>,
  message: string,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const value = await probe();

    if (value !== null) {
      return value;
    }

    if (Date.now() >= deadline) {
      throw new Error(message);
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function waitForDeliveryStatus(
  deliveryId: string,
  status: string,
): Promise<{ status: string; attemptCount: number }> {
  return waitFor(async () => {
    const delivery = await prisma.delivery.findUnique({
      where: { id: deliveryId },
      select: { status: true, attemptCount: true },
    });

    return delivery?.status === status ? delivery : null;
  }, `Timed out waiting for delivery ${deliveryId} to reach ${status}`);
}

interface ReceivedWebhook {
  method: string;
  path: string;
  eventId: string;
  timestamp: string;
  signature: string;
  body: string;
}

async function captureWebhook(
  request: IncomingMessage,
): Promise<ReceivedWebhook> {
  const body = await readRequestBody(request);

  return {
    method: request.method ?? "",
    path: request.url ?? "",
    eventId: String(request.headers["x-webhook-event-id"] ?? ""),
    timestamp: String(request.headers["x-webhook-timestamp"] ?? ""),
    signature: String(request.headers["x-webhook-signature"] ?? ""),
    body,
  };
}

function verifyAgainst(received: ReceivedWebhook, secret: string) {
  return verifyWebhookSignature({
    secret,
    timestampSeconds: Number(received.timestamp),
    rawBody: received.body,
    signature: received.signature,
  });
}

function expectGenuine(received: ReceivedWebhook, secret: string): void {
  expect(received.timestamp).toMatch(/^\d+$/);
  expect(received.signature).toMatch(/^[0-9a-f]{64}$/);
  expect(verifyAgainst(received, secret)).toMatchObject({ valid: true });
}

function expectRejectedAsMismatch(
  received: ReceivedWebhook,
  secret: string,
): void {
  expect(verifyAgainst(received, secret)).toMatchObject({
    valid: false,
    code: "signature_mismatch",
  });
}

describe("acceptance: end-to-end retry lifecycle", () => {
  it("exhausts automatic retries to failed, then manual retry delivers to success", async () => {
    const received: ReceivedWebhook[] = [];
    const receiver = await startHttpReceiver(async (request, response) => {
      received.push(await captureWebhook(request));

      if (received.length <= 5) {
        response.writeHead(503, { "Content-Type": "text/plain" });
        response.end("unavailable");
        return;
      }

      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    let backend: Awaited<ReturnType<typeof startBackend>> | undefined;

    try {
      backend = await startBackend(() => 0);
      const { server, baseUrl } = backend;
      const owner = await provisionUserWithApiKey(server.prisma, {
        email: `acceptance-retry-${randomUUID()}@example.com`,
      });

      const endpoint = await createEndpoint(
        baseUrl,
        owner.plaintextApiKey,
        {
          url: receiver.url,
          event_types: ["order.created"],
        },
      );

      const rawPayload = '{ "order_id" : "retry_1", "state": "failed-then-ok" }';
      const event = await ingestEvent(
        baseUrl,
        owner.plaintextApiKey,
        "order.created",
        rawPayload,
      );

      expect(event.delivery_count).toBe(1);

      const original = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });

      await expect(
        waitForDeliveryStatus(original.id, "failed"),
      ).resolves.toEqual({ status: "failed", attemptCount: 5 });

      const originalAttempts = await prisma.deliveryAttempt.findMany({
        where: { deliveryId: original.id },
        orderBy: { attemptNumber: "asc" },
      });

      expect(originalAttempts.map((attempt) => attempt.attemptNumber)).toEqual([
        1, 2, 3, 4, 5,
      ]);

      for (const attempt of originalAttempts) {
        expect(attempt).toMatchObject({
          statusCode: 503,
          responseBody: "unavailable",
          error: null,
          errorCode: null,
          classification: "retryable",
        });
      }

      expect(received).toHaveLength(5);

      for (const request of received) {
        expect(request).toMatchObject({
          method: "POST",
          eventId: event.event_id,
          body: rawPayload,
        });
        expectGenuine(request, endpoint.signing_secret);
      }

      const retryResponse = await apiRequest(
        baseUrl,
        owner.plaintextApiKey,
        "POST",
        `/api/v1/deliveries/${original.id}/retry`,
      );

      expect(retryResponse.status).toBe(201);

      const retry = retryResponse.body as unknown as { delivery_id: string };

      expect(retry.delivery_id).not.toBe(original.id);

      await expect(
        waitForDeliveryStatus(retry.delivery_id, "success"),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });

      expect(received).toHaveLength(6);
      expect(received[5]).toMatchObject({
        eventId: event.event_id,
        body: rawPayload,
      });
      expectGenuine(received[5]!, endpoint.signing_secret);

      const retryAttempts = await prisma.deliveryAttempt.findMany({
        where: { deliveryId: retry.delivery_id },
        select: {
          attemptNumber: true,
          statusCode: true,
          responseBody: true,
          classification: true,
        },
      });

      expect(retryAttempts).toEqual([
        {
          attemptNumber: 1,
          statusCode: 200,
          responseBody: "ok",
          classification: "success",
        },
      ]);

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

      const retryDetail = await apiRequest(
        baseUrl,
        owner.plaintextApiKey,
        "GET",
        `/api/v1/deliveries/${retry.delivery_id}`,
      );

      expect(retryDetail.status).toBe(200);
      expect(retryDetail.body).toMatchObject({
        id: retry.delivery_id,
        event_id: event.event_id,
        endpoint_id: endpoint.id,
        status: "success",
        attempt_count: 1,
      });
    } finally {
      try {
        await backend?.close();
      } finally {
        await receiver.close();
      }
    }
  });
});

describe("acceptance: multi-endpoint fan-out", () => {
  it("delivers one event only to the owner's active matching endpoints with per-endpoint signatures", async () => {
    const receivedA: ReceivedWebhook[] = [];
    const receivedB: ReceivedWebhook[] = [];
    const receiverA = await startHttpReceiver(async (request, response) => {
      receivedA.push(await captureWebhook(request));
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("a");
    });
    const receiverB = await startHttpReceiver(async (request, response) => {
      receivedB.push(await captureWebhook(request));
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("b");
    });

    let backend: Awaited<ReturnType<typeof startBackend>> | undefined;

    try {
      backend = await startBackend();
      const { server, baseUrl } = backend;
      const owner = await provisionUserWithApiKey(server.prisma, {
        email: `acceptance-fanout-owner-${randomUUID()}@example.com`,
      });
      const other = await provisionUserWithApiKey(server.prisma, {
        email: `acceptance-fanout-other-${randomUUID()}@example.com`,
      });

      const matchingA = await createEndpoint(
        baseUrl,
        owner.plaintextApiKey,
        { url: `${receiverA.url}/match-a`, event_types: ["order.created"] },
      );
      const matchingB = await createEndpoint(
        baseUrl,
        owner.plaintextApiKey,
        {
          url: `${receiverB.url}/match-b`,
          event_types: ["order.created", "order.updated"],
        },
      );
      await createEndpoint(baseUrl, owner.plaintextApiKey, {
        url: `${receiverA.url}/inactive`,
        event_types: ["order.created"],
        is_active: false,
      });
      await createEndpoint(baseUrl, owner.plaintextApiKey, {
        url: `${receiverA.url}/other-type`,
        event_types: ["order.updated"],
      });
      const deleted = await createEndpoint(baseUrl, owner.plaintextApiKey, {
        url: `${receiverA.url}/deleted`,
        event_types: ["order.created"],
      });
      const deleteResponse = await apiRequest(
        baseUrl,
        owner.plaintextApiKey,
        "DELETE",
        `/api/v1/endpoints/${deleted.id}`,
      );
      expect(deleteResponse.status).toBe(204);
      await createEndpoint(baseUrl, other.plaintextApiKey, {
        url: `${receiverA.url}/foreign`,
        event_types: ["order.created"],
      });

      const rawPayload = '{ "fanout" : true, "id": 7 }';
      const event = await ingestEvent(
        baseUrl,
        owner.plaintextApiKey,
        "order.created",
        rawPayload,
      );

      expect(event.delivery_count).toBe(2);

      const deliveries = await prisma.delivery.findMany({
        where: { eventId: event.event_id },
        select: { id: true, endpointId: true },
      });

      expect(deliveries).toHaveLength(2);
      expect(new Set(deliveries.map((delivery) => delivery.endpointId))).toEqual(
        new Set([matchingA.id, matchingB.id]),
      );

      for (const delivery of deliveries) {
        await expect(
          waitForDeliveryStatus(delivery.id, "success"),
        ).resolves.toEqual({ status: "success", attemptCount: 1 });
      }

      expect(receivedA).toHaveLength(1);
      expect(receivedA[0]).toMatchObject({
        method: "POST",
        path: "/match-a",
        eventId: event.event_id,
        body: rawPayload,
      });
      expectGenuine(receivedA[0]!, matchingA.signing_secret);
      expectRejectedAsMismatch(receivedA[0]!, matchingB.signing_secret);

      expect(receivedB).toHaveLength(1);
      expect(receivedB[0]).toMatchObject({
        method: "POST",
        path: "/match-b",
        eventId: event.event_id,
        body: rawPayload,
      });
      expectGenuine(receivedB[0]!, matchingB.signing_secret);
      expectRejectedAsMismatch(receivedB[0]!, matchingA.signing_secret);

      await expect(
        prisma.delivery.count({ where: { eventId: event.event_id } }),
      ).resolves.toBe(2);
    } finally {
      try {
        await backend?.close();
      } finally {
        await receiverA.close();
        await receiverB.close();
      }
    }
  });
});

describe("acceptance: secret rotation delivery", () => {
  it("signs subsequent deliveries with the rotated secret and rejects the old one", async () => {
    const received: ReceivedWebhook[] = [];
    const receiver = await startHttpReceiver(async (request, response) => {
      received.push(await captureWebhook(request));
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    let backend: Awaited<ReturnType<typeof startBackend>> | undefined;

    try {
      backend = await startBackend();
      const { server, baseUrl } = backend;
      const owner: ProvisionedUser = await provisionUserWithApiKey(
        server.prisma,
        { email: `acceptance-rotate-${randomUUID()}@example.com` },
      );

      const endpoint = await createEndpoint(
        baseUrl,
        owner.plaintextApiKey,
        {
          url: `${receiver.url}/rotate`,
          event_types: ["order.created"],
        },
      );
      const initialSecret = endpoint.signing_secret;

      const rawPayload1 = '{"sequence":1}';
      const event1 = await ingestEvent(
        baseUrl,
        owner.plaintextApiKey,
        "order.created",
        rawPayload1,
      );
      const delivery1 = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event1.event_id },
      });

      await waitForDeliveryStatus(delivery1.id, "success");
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        path: "/rotate",
        eventId: event1.event_id,
        body: rawPayload1,
      });
      expectGenuine(received[0]!, initialSecret);

      const rotateResponse = await apiRequest(
        baseUrl,
        owner.plaintextApiKey,
        "POST",
        `/api/v1/endpoints/${endpoint.id}/rotate-secret`,
      );

      expect(rotateResponse.status).toBe(200);

      const rotated = rotateResponse.body as unknown as {
        id: string;
        signing_secret: string;
      };

      expect(rotated.id).toBe(endpoint.id);
      expect(rotated.signing_secret).not.toBe(initialSecret);

      const rotatedSecret = rotated.signing_secret;

      expectRejectedAsMismatch(received[0]!, rotatedSecret);

      const endpointDetail = await apiRequest(
        baseUrl,
        owner.plaintextApiKey,
        "GET",
        `/api/v1/endpoints/${endpoint.id}`,
      );

      expect(endpointDetail.status).toBe(200);
      expect(endpointDetail.body).not.toHaveProperty("signing_secret");
      expect(JSON.stringify(endpointDetail.body)).not.toContain(rotatedSecret);

      const rawPayload2 = '{"sequence":2}';
      const event2 = await ingestEvent(
        baseUrl,
        owner.plaintextApiKey,
        "order.created",
        rawPayload2,
      );
      const delivery2 = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event2.event_id },
      });

      await waitForDeliveryStatus(delivery2.id, "success");
      expect(received).toHaveLength(2);
      expect(received[0]).toMatchObject({
        eventId: event1.event_id,
        body: rawPayload1,
      });
      expectGenuine(received[0]!, initialSecret);
      expect(received[1]).toMatchObject({
        path: "/rotate",
        eventId: event2.event_id,
        body: rawPayload2,
      });
      expectGenuine(received[1]!, rotatedSecret);
      expectRejectedAsMismatch(received[1]!, initialSecret);
    } finally {
      try {
        await backend?.close();
      } finally {
        await receiver.close();
      }
    }
  });
});
