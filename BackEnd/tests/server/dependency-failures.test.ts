import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { provisionUserWithApiKey } from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime, type RunningRuntime } from "../../src/runtime";
import { startServer } from "../../src/server";
import { startDeliveryWorker } from "../../src/worker/delivery-worker";
import {
  runDeliverySweep,
  startDeliverySweeper,
  type RunningDeliverySweeper,
} from "../../src/worker/delivery-sweeper";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { createLogCapture, type LogCapture } from "../support/log-capture";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF } from "../support/ssrf";
import {
  startTcpOutageProxy,
  type TcpOutageProxy,
} from "../support/tcp-proxy";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const BOOTSTRAP_API_KEY = "b".repeat(43);
const RAW_PAYLOAD = '{"hello":"world"}';

function testConfig(
  overrides: NodeJS.ProcessEnv = {},
  dependencies: { databaseUrl?: string; redisUrl?: string } = {},
) {
  return loadConfig({
    DATABASE_URL: dependencies.databaseUrl ?? testDatabaseUrl,
    REDIS_URL: dependencies.redisUrl ?? testRedisUrl,
    SECRET_ENCRYPTION_KEY: TEST_SECRET_ENCRYPTION_KEY.toString("base64"),
    BOOTSTRAP_API_KEY,
    PORT: "0",
    ALLOW_INSECURE_HTTP: "true",
    ...overrides,
  });
}

function proxiedUrl(baseUrl: string, proxy: TcpOutageProxy): string {
  const url = new URL(baseUrl);
  url.hostname = "127.0.0.1";
  url.port = String(proxy.port);
  return url.toString();
}

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const value = await probe();

    if (value !== null && value !== undefined && value !== false) {
      return value;
    }

    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the expected state");
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function waitForLog(
  capture: LogCapture,
  predicate: (record: Record<string, unknown>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, unknown>> {
  return waitFor(
    async () =>
      capture.records().find(predicate) as Record<string, unknown> | undefined,
    timeoutMs,
  );
}

async function createDeliveryFixture(
  url: string,
  overrides: { status?: string; attemptCount?: number } = {},
  existingUserId?: string,
): Promise<{
  user: { id: string };
  endpoint: { id: string };
  event: { id: string };
  delivery: { id: string };
}> {
  const user =
    existingUserId === undefined
      ? await prisma.user.create({
          data: { email: `dependency-${randomUUID()}@example.com` },
        })
      : { id: existingUserId };

  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url,
      eventTypes: ["order.created"],
      signingSecretCiphertext: encryptSigningSecret(
        generateSigningSecret(),
        TEST_SECRET_ENCRYPTION_KEY,
      ),
    },
  });

  const event = await prisma.event.create({
    data: {
      userId: user.id,
      type: "order.created",
      payload: { hello: "world" },
      rawPayload: RAW_PAYLOAD,
      deliveries: { create: { endpointId: endpoint.id } },
    },
    include: { deliveries: true },
  });

  const delivery = event.deliveries[0];

  if (delivery === undefined) {
    throw new Error("The fixture did not create a delivery");
  }

  if (overrides.status !== undefined || overrides.attemptCount !== undefined) {
    await prisma.delivery.update({
      where: { id: delivery.id },
      data: {
        status: overrides.status ?? delivery.status,
        attemptCount: overrides.attemptCount ?? delivery.attemptCount,
      },
    });
  }

  return { user, endpoint, event, delivery };
}

beforeEach(async () => {
  await truncateAll();
  await deliveryQueue.clear();
});

afterAll(async () => {
  await deliveryQueue.close();
  await prisma.$disconnect();
});

describe("dependency failure startup", () => {
  it("fails API startup quickly when PostgreSQL or Redis is unreachable", async () => {
    const startedAt = Date.now();
    await expect(
      startServer({
        config: testConfig(
          { PROCESS_ROLE: "api" },
          { databaseUrl: "postgresql://webhook:webhook_dev_password@127.0.0.1:1/webhook?schema=webhook_test" },
        ),
      }),
    ).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(5_000);

    const redisStartedAt = Date.now();
    await expect(
      startServer({
        config: testConfig(
          { PROCESS_ROLE: "api" },
          { redisUrl: "redis://127.0.0.1:1" },
        ),
      }),
    ).rejects.toThrow();
    expect(Date.now() - redisStartedAt).toBeLessThan(5_000);
  });

  it("fails worker startup quickly when PostgreSQL or Redis is unreachable", async () => {
    const dbStartedAt = Date.now();
    await expect(
      startRuntime(
        testConfig(
          { PROCESS_ROLE: "worker" },
          { databaseUrl: "postgresql://webhook:webhook_dev_password@127.0.0.1:1/webhook?schema=webhook_test" },
        ),
      ),
    ).rejects.toThrow();
    expect(Date.now() - dbStartedAt).toBeLessThan(5_000);

    const redisStartedAt = Date.now();
    await expect(
      startRuntime(
        testConfig(
          { PROCESS_ROLE: "worker" },
          { redisUrl: "redis://127.0.0.1:1" },
        ),
      ),
    ).rejects.toThrow();
    expect(Date.now() - redisStartedAt).toBeLessThan(5_000);
  });
});

describe("PostgreSQL outage", () => {
  it("returns the D18 internal error on API requests and recovers after PostgreSQL returns", async () => {
    const capture = createLogCapture();
    const dbProxy = await startTcpOutageProxy("127.0.0.1", 5432);
    let running: Awaited<ReturnType<typeof startServer>> | undefined;

    try {
      running = await startServer({
        config: testConfig(
          { PROCESS_ROLE: "api" },
          { databaseUrl: proxiedUrl(testDatabaseUrl, dbProxy) },
        ),
        logger: capture.logger,
      });
      const provisioned = await provisionUserWithApiKey(running.prisma, {
        email: `db-outage-api-${randomUUID()}@example.com`,
      });
      const baseUrl = `http://127.0.0.1:${running.port}`;

      const before = await fetch(`${baseUrl}/api/v1/events`, {
        headers: { Authorization: `Bearer ${provisioned.plaintextApiKey}` },
      });
      expect(before.status).toBe(200);

      await dbProxy.outage();

      const failedRead = await fetch(`${baseUrl}/api/v1/events`, {
        headers: { Authorization: `Bearer ${provisioned.plaintextApiKey}` },
      });
      expect(failedRead.status).toBe(500);
      expect(failedRead.headers.get("content-type")).toContain("application/json");
      await expect(failedRead.json()).resolves.toEqual({
        error: { code: "internal_error", message: "Internal server error" },
      });

      const failedWrite = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "order.created",
          payload: { marker: "must-not-commit" },
        }),
      });
      expect(failedWrite.status).toBe(500);
      await expect(failedWrite.json()).resolves.toEqual({
        error: { code: "internal_error", message: "Internal server error" },
      });

      await waitForLog(
        capture,
        (record) => record.msg === "Unhandled request error",
      );

      await dbProxy.restore();

      const recovered = await fetch(`${baseUrl}/api/v1/events`, {
        headers: { Authorization: `Bearer ${provisioned.plaintextApiKey}` },
      });
      expect(recovered.status).toBe(200);
      await expect(recovered.json()).resolves.toMatchObject({
        data: [],
        pagination: { total: 0 },
      });
    } finally {
      await running?.close().catch(() => undefined);
      await dbProxy.close();
    }
  });

  it("leaves the delivery pending when the worker cannot reach PostgreSQL and recovers through the sweeper", async () => {
    const capture = createLogCapture();
    const receivedEventIds: string[] = [];
    const receiver = await startHttpReceiver(async (requestObject, response) => {
      await readRequestBody(requestObject);
      receivedEventIds.push(String(requestObject.headers["x-webhook-event-id"] ?? ""));
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });
    const dbProxy = await startTcpOutageProxy("127.0.0.1", 5432);
    const proxiedDatabaseUrl = proxiedUrl(testDatabaseUrl, dbProxy);
    const workerPrisma = createPrismaClient(proxiedDatabaseUrl);
    let worker: Awaited<ReturnType<typeof startDeliveryWorker>> | undefined;
    let sweeper: RunningDeliverySweeper | undefined;

    try {
      const { delivery, event } = await createDeliveryFixture(receiver.url);

      worker = await startDeliveryWorker({
        prisma: workerPrisma,
        redisUrl: testRedisUrl,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        concurrency: 1,
        ssrf: PERMISSIVE_SSRF,
        logger: capture.logger,
      });
      sweeper = startDeliverySweeper({
        prisma: workerPrisma,
        queue: deliveryQueue.queue,
        intervalMs: 100,
        staleAfterMs: 0,
        logger: capture.logger,
      });

      await dbProxy.outage();
      await deliveryQueue.enqueueDelivery(delivery.id);

      const failedJobLog = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery job failed" &&
          record.delivery_id === delivery.id,
      );
      expect(failedJobLog).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        component: "delivery_worker",
      });

      await waitForLog(
        capture,
        (record) => record.msg === "Delivery sweep failed",
      );

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "pending", attemptCount: 0 });
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);
      expect(receivedEventIds).toEqual([]);

      await dbProxy.restore();

      await waitFor(async () => {
        const attempt = await prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id },
        });
        return attempt;
      });
      const attempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: delivery.id },
      });
      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });
      expect(receivedEventIds).toEqual([event.id]);
    } finally {
      await sweeper?.close().catch(() => undefined);
      await worker?.close().catch(() => undefined);
      await workerPrisma.$disconnect().catch(() => undefined);
      await dbProxy.close();
      await receiver.close();
    }
  });
});

describe("Redis outage", () => {
  it("accepts ingestion during a Redis outage, commits the delivery, and recovers through the sweeper", async () => {
    const capture = createLogCapture();
    const receivedEventIds: string[] = [];
    const receiver = await startHttpReceiver(async (requestObject, response) => {
      await readRequestBody(requestObject);
      receivedEventIds.push(String(requestObject.headers["x-webhook-event-id"] ?? ""));
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });
    const redisProxy = await startTcpOutageProxy("127.0.0.1", 6379);
    const proxiedRedisUrl = proxiedUrl(testRedisUrl, redisProxy);
    let runtime: RunningRuntime | undefined;
    let sweeper: RunningDeliverySweeper | undefined;

    try {
      runtime = await startRuntime(
        testConfig(
          { PROCESS_ROLE: "all", WORKER_CONCURRENCY: "1" },
          { redisUrl: proxiedRedisUrl },
        ),
        { ssrf: PERMISSIVE_SSRF, logger: capture.logger },
      );
      const server = runtime.server;

      if (server === undefined) {
        throw new Error("PROCESS_ROLE=all must start the API");
      }

      // Short-interval sweeper with the same Prisma/queue instances as the
      // runtime, so recovery is observable without waiting 60 seconds (D15).
      sweeper = startDeliverySweeper({
        prisma: server.prisma,
        queue: server.deliveryQueue.queue,
        intervalMs: 100,
        staleAfterMs: 0,
        logger: capture.logger,
      });

      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `redis-outage-ingest-${randomUUID()}@example.com`,
      });
      const baseUrl = `http://127.0.0.1:${server.port}`;
      const endpointResponse = await fetch(`${baseUrl}/api/v1/endpoints`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: receiver.url,
          event_types: ["order.created"],
        }),
      });
      expect(endpointResponse.status).toBe(201);

      await redisProxy.outage();
      await waitForLog(
        capture,
        (record) =>
          record.msg === "Queue error" ||
          record.msg === "Redis client error" ||
          record.msg === "Worker error",
      );

      const eventResponse = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "order.created",
          payload: { marker: "redis-outage" },
        }),
      });
      expect(eventResponse.status).toBe(202);
      const event = (await eventResponse.json()) as {
        event_id: string;
        delivery_count: number;
      };
      expect(event.delivery_count).toBe(1);

      const warning = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery enqueue failed; sweeper will recover" &&
          record.event_id === event.event_id,
      );
      expect(warning).toMatchObject({
        level: 40,
        event_id: event.event_id,
      });

      const storedDelivery = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });
      expect(warning["delivery_id"]).toBe(storedDelivery.id);
      expect(warning["job_id"]).toBe(storedDelivery.id);
      expect(warning["request_id"]).toBe(eventResponse.headers.get("x-request-id"));
      expect(storedDelivery).toMatchObject({
        status: "pending",
        attemptCount: 0,
      });
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: storedDelivery.id } }),
      ).resolves.toBe(0);
      expect(receivedEventIds).toEqual([]);

      await redisProxy.restore();

      await waitFor(async () => {
        const delivery = await prisma.delivery.findUniqueOrThrow({
          where: { id: storedDelivery.id },
          select: { status: true, attemptCount: true },
        });
        return delivery.status === "success" && delivery.attemptCount === 1
          ? delivery
          : undefined;
      });

      const attempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: storedDelivery.id },
      });
      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });
      expect(receivedEventIds).toEqual([event.event_id]);

      const records = capture.records();
      expect(
        records.some(
          (record) =>
            record.msg === "Stale delivery re-enqueued" &&
            record.delivery_id === storedDelivery.id &&
            record.job_id === storedDelivery.id,
        ),
      ).toBe(true);
      expect(
        records.some(
          (record) =>
            record.component === "redis" ||
            record.component === "delivery_queue" ||
            record.component === "delivery_worker",
        ),
      ).toBe(true);
    } finally {
      await sweeper?.close().catch(() => undefined);
      await runtime?.close().catch(() => undefined);
      await redisProxy.close();
      await receiver.close();
    }
  });

  it("returns 201 for manual retry during a Redis outage and leaves the new delivery for the sweeper", async () => {
    const capture = createLogCapture();
    const redisProxy = await startTcpOutageProxy("127.0.0.1", 6379);
    let running: Awaited<ReturnType<typeof startServer>> | undefined;

    try {
      const provisioned = await provisionUserWithApiKey(prisma, {
        email: `redis-outage-retry-${randomUUID()}@example.com`,
      });
      const fixture = await createDeliveryFixture(
        "https://example.com/webhook",
        { status: "failed", attemptCount: 5 },
        provisioned.user.id,
      );
      running = await startServer({
        config: testConfig(
          { PROCESS_ROLE: "api" },
          { redisUrl: proxiedUrl(testRedisUrl, redisProxy) },
        ),
        logger: capture.logger,
      });
      const baseUrl = `http://127.0.0.1:${running.port}`;

      await redisProxy.outage();
      await waitForLog(
        capture,
        (record) => record.msg === "Queue error" || record.msg === "Redis client error",
      );

      const retryResponse = await fetch(
        `${baseUrl}/api/v1/deliveries/${fixture.delivery.id}/retry`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${provisioned.plaintextApiKey}` },
        },
      );
      expect(retryResponse.status).toBe(201);
      const retry = (await retryResponse.json()) as { delivery_id: string };
      expect(retry.delivery_id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );

      const warning = await waitForLog(
        capture,
        (record) =>
          record.msg === "Manual retry enqueue failed; sweeper will recover" &&
          record.delivery_id === retry.delivery_id,
      );
      expect(warning).toMatchObject({
        level: 40,
        event_id: fixture.event.id,
        delivery_id: retry.delivery_id,
        job_id: retry.delivery_id,
        source_delivery_id: fixture.delivery.id,
      });
      expect(warning["request_id"]).toBe(
        retryResponse.headers.get("x-request-id"),
      );

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: retry.delivery_id },
          select: { status: true, attemptCount: true, eventId: true, endpointId: true },
        }),
      ).resolves.toEqual({
        status: "pending",
        attemptCount: 0,
        eventId: fixture.event.id,
        endpointId: fixture.endpoint.id,
      });
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: fixture.delivery.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: "failed" });

      await redisProxy.restore();

      const sweep = await runDeliverySweep({
        prisma: running.prisma,
        queue: running.deliveryQueue.queue,
        staleAfterMs: 0,
      });
      expect(sweep).toEqual({ scanned: 1, enqueued: 1 });
      const job = await running.deliveryQueue.queue.getJob(retry.delivery_id);
      expect(job).toBeDefined();
      await expect(job!.getState()).resolves.toBe("waiting");
    } finally {
      await running?.close().catch(() => undefined);
      await redisProxy.close();
    }
  });
});
