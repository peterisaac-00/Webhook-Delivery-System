import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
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

/**
 * The payload keeps non-canonical whitespace on purpose: the delivered body
 * must be the exact stored slice, not a re-serialization (D25).
 */
const RAW_PAYLOAD = '{ "order_id" : "ord_123", "total": 42.5 }';
const REQUEST_BODY = `{"type":"order.created","payload":${RAW_PAYLOAD}}`;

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

async function waitForAttempt(deliveryId: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const attempt = await prisma.deliveryAttempt.findFirst({
      where: { deliveryId },
    });

    if (attempt !== null) {
      return attempt;
    }

    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the delivery attempt");
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("full delivery path", () => {
  it("creates an endpoint, ingests an event, and delivers the exact payload", async () => {
    const received: {
      method?: string;
      path?: string;
      contentType?: string;
      eventId?: string;
      timestamp?: string;
      signature?: string;
      body?: string;
    } = {};

    const receiver = await startHttpReceiver(async (request, response) => {
      received.method = request.method;
      received.path = request.url;
      received.contentType = String(
        request.headers["content-type"] ?? "",
      );
      received.eventId = String(request.headers["x-webhook-event-id"] ?? "");
      received.timestamp = String(
        request.headers["x-webhook-timestamp"] ?? "",
      );
      received.signature = String(
        request.headers["x-webhook-signature"] ?? "",
      );
      received.body = await readRequestBody(request);
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("received");
    });

    let runtime: RunningRuntime | undefined;

    try {
      runtime = await startRuntime(testConfig(), { ssrf: PERMISSIVE_SSRF });

      if (runtime.server === undefined || runtime.worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and the worker");
      }

      const server = runtime.server;
      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `full-path-${randomUUID()}@example.com`,
      });
      const baseUrl = `http://127.0.0.1:${server.port}`;
      const endpointUrl = `${receiver.url}/webhooks/orders`;

      const endpointResponse = await fetch(`${baseUrl}/api/v1/endpoints`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: endpointUrl,
          event_types: ["order.created"],
        }),
      });

      expect(endpointResponse.status).toBe(201);

      const endpoint = (await endpointResponse.json()) as {
        id: string;
        url: string;
        is_active: boolean;
        event_types: string[];
        signing_secret: string;
      };

      expect(endpoint).toMatchObject({
        url: endpointUrl,
        is_active: true,
        event_types: ["order.created"],
      });
      expect(endpoint.signing_secret).toMatch(/^whsec_/);

      const eventResponse = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: REQUEST_BODY,
      });

      expect(eventResponse.status).toBe(202);

      const event = (await eventResponse.json()) as {
        event_id: string;
        delivery_count: number;
      };

      expect(event.delivery_count).toBe(1);

      const delivery = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });
      const attempt = await waitForAttempt(delivery.id);

      expect(received).toEqual({
        method: "POST",
        path: "/webhooks/orders",
        contentType: "application/json",
        eventId: event.event_id,
        timestamp: expect.stringMatching(/^\d+$/),
        signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        body: RAW_PAYLOAD,
      });

      // Independent verifier: recompute the D13 signature from the returned
      // endpoint secret and the exact received bytes.
      const verifiedSignature = createHmac(
        "sha256",
        Buffer.from(endpoint.signing_secret, "utf8"),
      )
        .update(`${received.timestamp}.${received.body}`, "utf8")
        .digest("hex");

      expect(received.signature).toBe(verifiedSignature);

      // D13 binds the timestamp to the payload, so a stale/tampered copy fails.
      expect(
        createHmac("sha256", Buffer.from(endpoint.signing_secret, "utf8"))
          .update(`${Number(received.timestamp) + 1}.${received.body}`, "utf8")
          .digest("hex"),
      ).not.toBe(received.signature);

      expect(attempt).toMatchObject({
        deliveryId: delivery.id,
        attemptNumber: 1,
        statusCode: 200,
        responseBody: "received",
        error: null,
        errorCode: null,
        classification: "success",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { endpointId: true, status: true, attemptCount: true },
        }),
      ).resolves.toEqual({
        endpointId: endpoint.id,
        status: "success",
        attemptCount: 1,
      });

      const storedEvent = await prisma.event.findUniqueOrThrow({
        where: { id: event.event_id },
        select: { type: true, payload: true, rawPayload: true },
      });

      expect(storedEvent).toEqual({
        type: "order.created",
        payload: { order_id: "ord_123", total: 42.5 },
        rawPayload: RAW_PAYLOAD,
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
