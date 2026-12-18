import { randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import { createApp } from "../../src/http/app";
import { provisionUserWithApiKey } from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime, type RunningRuntime } from "../../src/runtime";
import { REDACTED_VALUE } from "../../src/security/redaction";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { createLogCapture } from "../support/log-capture";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF, PUBLIC_LOOKUP } from "../support/ssrf";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const BOOTSTRAP_API_KEY = "b".repeat(43);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

describe("structured log traceability", () => {
  it("traces one delivery from API ingestion through the queue to the worker with no secrets or payloads logged", async () => {
    const capture = createLogCapture();
    const payloadMarker = `payload-marker-${randomUUID()}`;
    const responseMarker = `response-marker-${randomUUID()}`;
    const receiver = await startHttpReceiver(async (requestObject, response) => {
      await readRequestBody(requestObject);
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(responseMarker);
    });

    let runtime: RunningRuntime | undefined;

    try {
      runtime = await startRuntime(testConfig(), {
        ssrf: PERMISSIVE_SSRF,
        logger: capture.logger,
      });

      if (runtime.server === undefined || runtime.worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and the worker");
      }

      const server = runtime.server;
      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `logging-${randomUUID()}@example.com`,
      });
      const baseUrl = `http://127.0.0.1:${server.port}`;

      const endpointResponse = await fetch(`${baseUrl}/api/v1/endpoints`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: `${receiver.url}/logging-hook`,
          event_types: ["order.created"],
        }),
      });
      expect(endpointResponse.status).toBe(201);
      const endpoint = (await endpointResponse.json()) as {
        id: string;
        signing_secret: string;
      };

      const rawPayload = `{ "marker" : "${payloadMarker}" }`;
      const eventResponse = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "X-Bootstrap-Key": BOOTSTRAP_API_KEY,
          "Content-Type": "application/json",
        },
        body: `{"type":"order.created","payload":${rawPayload}}`,
      });
      expect(eventResponse.status).toBe(202);

      const eventRequestId = eventResponse.headers.get("x-request-id");
      expect(eventRequestId).toMatch(UUID_PATTERN);

      const event = (await eventResponse.json()) as {
        event_id: string;
        delivery_count: number;
      };
      expect(event.delivery_count).toBe(1);

      const delivery = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });
      const attempt = await waitForAttempt(delivery.id);

      await vi.waitFor(() => {
        const records = capture.records();
        expect(
          records.some(
            (record) =>
              record.msg === "Delivery succeeded" &&
              record.attempt_id === attempt.id,
          ),
        ).toBe(true);
        expect(
          records.some(
            (record) =>
              record.msg === "request completed" &&
              (record.req as { url?: string } | undefined)?.url ===
                "/api/v1/events",
          ),
        ).toBe(true);
      });

      const records = capture.records();

      for (const line of capture.lines) {
        expect(() => JSON.parse(line)).not.toThrow();
      }

      // API: ingestion and per-delivery enqueue share the HTTP request ID and
      // carry the event/delivery IDs that connect to the queue job.
      const ingestion = records.find(
        (record) =>
          record.msg === "Event ingested" &&
          record.event_id === event.event_id,
      );
      expect(ingestion).toMatchObject({
        request_id: eventRequestId,
        event_id: event.event_id,
        delivery_count: 1,
      });

      const completion = records.find(
        (record) =>
          record.msg === "request completed" &&
          (record.req as { url?: string } | undefined)?.url ===
            "/api/v1/events",
      );
      expect(completion).toMatchObject({
        request_id: eventRequestId,
        event_id: event.event_id,
        delivery_count: 1,
        res: { statusCode: 202 },
      });
      const requestHeaders = (
        completion?.req as { headers: Record<string, unknown> }
      ).headers;
      expect(requestHeaders["authorization"]).toBe(REDACTED_VALUE);
      expect(requestHeaders["x-bootstrap-key"]).toBe(REDACTED_VALUE);

      const enqueued = records.find(
        (record) =>
          record.msg === "Delivery enqueued" &&
          record.delivery_id === delivery.id,
      );
      expect(enqueued).toMatchObject({
        request_id: eventRequestId,
        event_id: event.event_id,
        delivery_id: delivery.id,
        job_id: delivery.id,
      });

      // Worker: the BullMQ job ID equals the delivery ID (D15), and the
      // attempt log carries the committed attempt row ID from the database.
      const claimed = records.find(
        (record) =>
          record.msg === "Delivery claimed" &&
          record.delivery_id === delivery.id,
      );
      expect(claimed).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        event_id: event.event_id,
      });

      const succeeded = records.find(
        (record) =>
          record.msg === "Delivery succeeded" &&
          record.attempt_id === attempt.id,
      );
      expect(succeeded).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        event_id: event.event_id,
        attempt_id: attempt.id,
        attempt_number: 1,
        status_code: 200,
        error_code: null,
        classification: "success",
        delivery_status: "success",
      });

      // D19 redaction audit across every line produced by this flow.
      const output = capture.text();
      for (const forbidden of [
        provisioned.plaintextApiKey,
        endpoint.signing_secret,
        BOOTSTRAP_API_KEY,
        payloadMarker,
        responseMarker,
      ]) {
        expect(output).not.toContain(forbidden);
      }
    } finally {
      try {
        await runtime?.close();
      } finally {
        await receiver.close();
      }
    }
  });

  it("logs enqueue failures with event/delivery IDs and still returns 202", async () => {
    const capture = createLogCapture();
    const payloadMarker = `payload-marker-${randomUUID()}`;
    const failingQueue = {
      enqueueDelivery: async () => {
        throw new Error(
          `redis unavailable; X-Bootstrap-Key: ${BOOTSTRAP_API_KEY}`,
        );
      },
    };

    const app = createApp({
      logger: capture.logger,
      api: {
        prisma,
        bootstrapApiKey: BOOTSTRAP_API_KEY,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        allowInsecureHttp: false,
        deliveryQueue: failingQueue,
        ssrf: { ...PERMISSIVE_SSRF, lookup: PUBLIC_LOOKUP },
      },
    });

    const provisioned = await provisionUserWithApiKey(prisma, {
      email: `enqueue-failure-${randomUUID()}@example.com`,
    });

    const endpointResponse = await request(app)
      .post("/api/v1/endpoints")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
      .send({
        url: "https://example.com/webhook",
        event_types: ["order.created"],
      });
    expect(endpointResponse.status).toBe(201);
    const signingSecret = endpointResponse.body.signing_secret as string;
    capture.clear();

    const eventResponse = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
      .send({ type: "order.created", payload: { marker: payloadMarker } });

    expect(eventResponse.status).toBe(202);
    const eventId = eventResponse.body.event_id as string;
    const requestId = eventResponse.headers["x-request-id"];
    expect(requestId).toMatch(UUID_PATTERN);

    await vi.waitFor(() => {
      expect(
        capture
          .records()
          .some(
            (record) =>
              record.msg === "Delivery enqueue failed; sweeper will recover" &&
              record.event_id === eventId,
          ),
      ).toBe(true);
    });

    const records = capture.records();
    const warning = records.find(
      (record) =>
        record.msg === "Delivery enqueue failed; sweeper will recover" &&
        record.event_id === eventId,
    );
    expect(warning).toMatchObject({
      level: 40,
      request_id: requestId,
      event_id: eventId,
    });
    expect(warning?.["delivery_id"]).toMatch(UUID_PATTERN);
    expect(warning?.["job_id"]).toBe(warning?.["delivery_id"]);
    expect(JSON.stringify(warning?.["err"])).toContain(REDACTED_VALUE);

    const storedDelivery = await prisma.delivery.findFirstOrThrow({
      where: { eventId },
    });
    expect(warning?.["delivery_id"]).toBe(storedDelivery.id);

    const completion = records.find(
      (record) =>
        record.msg === "request completed" &&
        (record.req as { url?: string } | undefined)?.url === "/api/v1/events",
    );
    expect(completion).toMatchObject({
      request_id: requestId,
      event_id: eventId,
      delivery_count: 1,
      res: { statusCode: 202 },
    });

    const output = capture.text();
    for (const forbidden of [
      provisioned.plaintextApiKey,
      signingSecret,
      BOOTSTRAP_API_KEY,
      payloadMarker,
    ]) {
      expect(output).not.toContain(forbidden);
    }
  });
});
