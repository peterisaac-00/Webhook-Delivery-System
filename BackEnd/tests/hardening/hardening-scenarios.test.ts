import { randomUUID } from "node:crypto";

import { Router } from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { generateApiKey } from "../../src/auth/api-key";
import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { createApp, MAX_REQUEST_BODY_BYTES } from "../../src/http/app";
import {
  runShutdownSteps,
  runShutdownStepsConcurrently,
} from "../../src/lifecycle";
import { provisionUserWithApiKey } from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime, type RunningRuntime } from "../../src/runtime";
import { REDACTED_VALUE } from "../../src/security/redaction";
import { startDeliveryWorker } from "../../src/worker/delivery-worker";
import {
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
import { PERMISSIVE_SSRF, PUBLIC_LOOKUP } from "../support/ssrf";
import {
  startTcpOutageProxy,
  type TcpOutageProxy,
} from "../support/tcp-proxy";

/**
 * M5.5 — cross-cutting hardening suite. Proves shutdown safety, the D18 error
 * mapping, D19 log redaction, and dependency failure/recovery together against
 * the real PostgreSQL and Redis services.
 */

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

function expectStructuredJson(capture: LogCapture): void {
  for (const line of capture.lines) {
    expect(() => JSON.parse(line)).not.toThrow();
  }
}

function expectAbsent(capture: LogCapture, values: readonly string[]): void {
  const output = capture.text();

  for (const value of values) {
    if (value.length > 0) {
      expect(output).not.toContain(value);
    }
  }
}

function expectErrorEnvelope(
  status: number,
  headers: Record<string, unknown>,
  body: unknown,
  expectedStatus: number,
  code: string,
  message: string,
): void {
  expect(status).toBe(expectedStatus);
  expect(String(headers["content-type"] ?? "")).toContain("application/json");
  expect(headers["x-request-id"]).toMatch(UUID_PATTERN);
  expect(body).toEqual({ error: { code, message } });
}

describe("hardening: failure-tolerant cleanup", () => {
  it("runs every sequential cleanup step and rethrows the first failure", async () => {
    const order: string[] = [];
    const firstFailure = new Error("close queue failed");
    const secondFailure = new Error("disconnect failed");

    await expect(
      runShutdownSteps([
        () => {
          order.push("stop-http");
        },
        async () => {
          order.push("close-queue");
          throw firstFailure;
        },
        () => {
          order.push("close-redis");
        },
        async () => {
          order.push("disconnect-prisma");
          throw secondFailure;
        },
      ]),
    ).rejects.toBe(firstFailure);

    expect(order).toEqual([
      "stop-http",
      "close-queue",
      "close-redis",
      "disconnect-prisma",
    ]);

    order.length = 0;
    await expect(
      runShutdownSteps([
        () => {
          order.push("only");
        },
      ]),
    ).resolves.toBeUndefined();
    expect(order).toEqual(["only"]);
  });

  it("starts concurrent drains together and waits for all to settle before rethrowing", async () => {
    const started: string[] = [];
    const firstFailure = new Error("http drain failed");
    const secondFailure = new Error("worker drain failed");
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let secondFinished = false;

    const all = runShutdownStepsConcurrently([
      async () => {
        started.push("http");
        throw firstFailure;
      },
      async () => {
        started.push("worker");
        await secondGate;
        secondFinished = true;
        throw secondFailure;
      },
      () => {
        started.push("sweeper");
      },
    ]);

    await vi.waitFor(() => {
      expect(started).toEqual(["http", "worker", "sweeper"]);
    });

    let settled = false;
    void all.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(settled).toBe(false);
    expect(secondFinished).toBe(false);

    releaseSecond();
    await expect(all).rejects.toBe(firstFailure);
    expect(secondFinished).toBe(true);
  });
});

describe("hardening: shutdown preserves in-flight retry state", () => {
  it("drains an active delivery that schedules a retry and resumes on attempt 2 after restart", async () => {
    const capture = createLogCapture();
    const payloadMarker = `shutdown-retry-payload-${randomUUID()}`;
    const responseMarker = `shutdown-retry-response-${randomUUID()}`;
    const rawPayload = JSON.stringify({ marker: payloadMarker });
    const signingSecret = generateSigningSecret();
    const receivedBodies: string[] = [];
    let attemptsReceived = 0;
    let firstAttemptStartedResolve!: () => void;
    const firstAttemptStarted = new Promise<void>((resolve) => {
      firstAttemptStartedResolve = resolve;
    });
    let releaseFirstAttemptResolve!: () => void;
    const releaseFirstAttempt = new Promise<void>((resolve) => {
      releaseFirstAttemptResolve = resolve;
    });

    const receiver = await startHttpReceiver(async (requestObject, response) => {
      const body = await readRequestBody(requestObject);
      receivedBodies.push(body);
      attemptsReceived += 1;

      if (attemptsReceived === 1) {
        firstAttemptStartedResolve();
        await releaseFirstAttempt;
        response.writeHead(503, { "Content-Type": "text/plain" });
        response.end(responseMarker);
        return;
      }

      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    const user = await prisma.user.create({
      data: { email: `hardening-retry-${randomUUID()}@example.com` },
    });
    const endpoint = await prisma.endpoint.create({
      data: {
        userId: user.id,
        url: receiver.url,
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
        payload: { marker: payloadMarker },
        rawPayload,
        deliveries: { create: { endpointId: endpoint.id } },
      },
      include: { deliveries: true },
    });
    const delivery = event.deliveries[0];

    if (delivery === undefined) {
      throw new Error("The fixture did not create a delivery");
    }

    let firstWorker: Awaited<ReturnType<typeof startDeliveryWorker>> | undefined;
    let secondWorker: Awaited<ReturnType<typeof startDeliveryWorker>> | undefined;

    try {
      firstWorker = await startDeliveryWorker({
        prisma,
        redisUrl: testRedisUrl,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        concurrency: 1,
        retryRandom: () => 0.5,
        ssrf: PERMISSIVE_SSRF,
        logger: capture.logger,
      });

      await deliveryQueue.enqueueDelivery(delivery.id);
      await firstAttemptStarted;

      let closed = false;
      const closing = firstWorker.close().then(() => {
        closed = true;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(closed).toBe(false);
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);

      releaseFirstAttemptResolve();
      await closing;
      expect(closed).toBe(true);

      const afterShutdown = await prisma.delivery.findUniqueOrThrow({
        where: { id: delivery.id },
        select: {
          status: true,
          attemptCount: true,
          nextAttemptAt: true,
          claimToken: true,
        },
      });
      expect(afterShutdown).toMatchObject({
        status: "retrying",
        attemptCount: 1,
        claimToken: null,
      });
      expect(afterShutdown.nextAttemptAt).not.toBeNull();
      expect(receivedBodies).toEqual([rawPayload]);

      const firstAttempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: delivery.id },
      });
      expect(firstAttempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 503,
        classification: "retryable",
      });

      const survivingJob = await deliveryQueue.queue.getJob(delivery.id);
      expect(survivingJob).toBeDefined();
      const survivingState = await survivingJob!.getState();
      expect(["delayed", "waiting"]).toContain(survivingState);
      expect(attemptsReceived).toBe(1);

      firstWorker = undefined;

      secondWorker = await startDeliveryWorker({
        prisma,
        redisUrl: testRedisUrl,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        concurrency: 1,
        retryRandom: () => 0.5,
        ssrf: PERMISSIVE_SSRF,
        logger: capture.logger,
      });

      const secondAttempt = await waitFor(async () => {
        return prisma.deliveryAttempt.findFirst({
          where: { deliveryId: delivery.id, attemptNumber: 2 },
        });
      });

      expect(secondAttempt).toMatchObject({
        attemptNumber: 2,
        statusCode: 200,
        classification: "success",
      });
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 2 });

      const attempts = await prisma.deliveryAttempt.findMany({
        where: { deliveryId: delivery.id },
        orderBy: { attemptNumber: "asc" },
        select: { attemptNumber: true },
      });
      expect(attempts.map((attempt) => attempt.attemptNumber)).toEqual([1, 2]);
      expect(receivedBodies).toEqual([rawPayload, rawPayload]);

      const retryLog = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery retry scheduled" &&
          record.delivery_id === delivery.id,
      );
      expect(retryLog).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        event_id: event.id,
        attempt_id: firstAttempt.id,
        attempt_number: 1,
        delivery_status: "retrying",
        classification: "retryable",
        status_code: 503,
      });

      const successLog = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery succeeded" &&
          record.delivery_id === delivery.id,
      );
      expect(successLog).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        event_id: event.id,
        attempt_id: secondAttempt.id,
        attempt_number: 2,
        delivery_status: "success",
        classification: "success",
        status_code: 200,
      });

      expectStructuredJson(capture);
      expectAbsent(capture, [
        signingSecret,
        payloadMarker,
        responseMarker,
        rawPayload,
      ]);
    } finally {
      releaseFirstAttemptResolve();
      await firstWorker?.close().catch(() => undefined);
      await secondWorker?.close().catch(() => undefined);
      await receiver.close();
    }
  });
});

describe("hardening: error mapping and log redaction", () => {
  it("maps malformed and oversized JSON to D18 errors without echoing or logging secrets or payloads", async () => {
    const capture = createLogCapture();
    const provisioned = await provisionUserWithApiKey(prisma, {
      email: `hardening-parser-${randomUUID()}@example.com`,
    });
    const signingSecret = generateSigningSecret();
    const payloadMarker = `parser-payload-${randomUUID()}`;
    const app = createApp({
      logger: capture.logger,
      api: {
        prisma,
        bootstrapApiKey: BOOTSTRAP_API_KEY,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        allowInsecureHttp: false,
        deliveryQueue: { enqueueDelivery: async () => undefined },
        ssrf: { lookup: PUBLIC_LOOKUP },
      },
    });

    const malformedBody = `{"type":"order.created","payload":{"marker":"${payloadMarker}"},"leak":"${provisioned.plaintextApiKey}"`;
    const malformed = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
      .set("X-Bootstrap-Key", BOOTSTRAP_API_KEY)
      .set("Content-Type", "application/json")
      .send(malformedBody);

    expectErrorEnvelope(
      malformed.status,
      malformed.headers,
      malformed.body,
      400,
      "validation_error",
      "Request body is not valid JSON",
    );

    const oversizedBody = JSON.stringify({
      type: "order.created",
      payload: { marker: payloadMarker, data: "x".repeat(MAX_REQUEST_BODY_BYTES) },
      leak: provisioned.plaintextApiKey,
      secret: signingSecret,
    });
    const oversized = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
      .set("X-Bootstrap-Key", BOOTSTRAP_API_KEY)
      .set("Content-Type", "application/json")
      .send(oversizedBody);

    expectErrorEnvelope(
      oversized.status,
      oversized.headers,
      oversized.body,
      413,
      "payload_too_large",
      "Request body is too large",
    );

    await expect(prisma.event.count()).resolves.toBe(0);

    const records = capture.records();

    for (const response of [malformed, oversized]) {
      const requestId = response.headers["x-request-id"];
      expect(requestId).toMatch(UUID_PATTERN);
      const completion = records.find(
        (record) =>
          record.msg === "request completed" &&
          record.request_id === requestId,
      );
      expect(completion).toMatchObject({
        request_id: requestId,
        res: { statusCode: response.status },
        req: {
          headers: {
            authorization: REDACTED_VALUE,
            "x-bootstrap-key": REDACTED_VALUE,
          },
        },
      });
    }

    expectStructuredJson(capture);
    expectAbsent(capture, [
      provisioned.plaintextApiKey,
      BOOTSTRAP_API_KEY,
      signingSecret,
      payloadMarker,
    ]);

    const responseText = JSON.stringify([malformed.body, oversized.body]);
    for (const forbidden of [
      provisioned.plaintextApiKey,
      signingSecret,
      payloadMarker,
      "stack",
    ]) {
      expect(responseText).not.toContain(forbidden);
    }
  });

  it("returns a generic 500 and redacts credential and payload fields attached to thrown errors", async () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const signingSecret = generateSigningSecret();
    const ciphertextMarker = `ciphertext-${randomUUID()}`;
    const payloadMarker = `error-payload-${randomUUID()}`;
    const responseMarker = `error-response-${randomUUID()}`;
    const routes = Router();

    routes.get("/hardening-failure", () => {
      const error = Object.assign(
        new Error(
          `internal failure with ${key} and ${signingSecret} using X-Bootstrap-Key: ${BOOTSTRAP_API_KEY}`,
        ),
        {
          api_key: key,
          signing_secret: signingSecret,
          signingSecretCiphertext: ciphertextMarker,
          payload: { marker: payloadMarker },
          rawPayload: JSON.stringify({ marker: payloadMarker }),
          response_body: `body-${responseMarker}`,
          context: {
            nested: {
              authorization: `Bearer ${key}`,
              note: `leaked ${signingSecret}`,
            },
          },
        },
      );
      throw error;
    });

    const app = createApp({ logger: capture.logger, routes });
    const response = await request(app)
      .get("/hardening-failure")
      .set("Authorization", `Bearer ${key}`)
      .set("X-Bootstrap-Key", BOOTSTRAP_API_KEY);

    expectErrorEnvelope(
      response.status,
      response.headers,
      response.body,
      500,
      "internal_error",
      "Internal server error",
    );

    const errorLog = await waitForLog(
      capture,
      (record) => record.msg === "Unhandled request error",
    );
    expect(errorLog).toMatchObject({
      level: 50,
      err: { type: "Error" },
    });
    expect(errorLog["err"]).toMatchObject({
      api_key: REDACTED_VALUE,
      signing_secret: REDACTED_VALUE,
      signingSecretCiphertext: REDACTED_VALUE,
      payload: REDACTED_VALUE,
      rawPayload: REDACTED_VALUE,
      response_body: REDACTED_VALUE,
      context: {
        nested: {
          authorization: REDACTED_VALUE,
          note: `leaked ${REDACTED_VALUE}`,
        },
      },
    });

    const serializedError = JSON.stringify(errorLog["err"]);
    expect(serializedError).toContain(REDACTED_VALUE);

    for (const serializedLine of capture.lines) {
      expect(() => JSON.parse(serializedLine)).not.toThrow();
    }

    expectAbsent(capture, [
      key,
      signingSecret,
      BOOTSTRAP_API_KEY,
      ciphertextMarker,
      payloadMarker,
      responseMarker,
    ]);
  });
});

describe("hardening: PostgreSQL outage and recovery in the all-in-one runtime", () => {
  it("maps API failures to D18 500s, preserves pending work, logs redacted errors, and recovers without restart", async () => {
    const capture = createLogCapture();
    const payloadMarker = `db-outage-payload-${randomUUID()}`;
    const responseMarker = `db-outage-response-${randomUUID()}`;
    const rejectedPayloadMarker = `db-outage-rejected-${randomUUID()}`;
    const receivedEventIds: string[] = [];
    const databasePassword = new URL(testDatabaseUrl).password;
    const receiver = await startHttpReceiver(async (requestObject, response) => {
      await readRequestBody(requestObject);
      receivedEventIds.push(
        String(requestObject.headers["x-webhook-event-id"] ?? ""),
      );
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(responseMarker);
    });
    const dbProxy = await startTcpOutageProxy("127.0.0.1", 5432);
    let runtime: RunningRuntime | undefined;
    let sweeper: RunningDeliverySweeper | undefined;

    try {
      runtime = await startRuntime(
        testConfig(
          { PROCESS_ROLE: "all", WORKER_CONCURRENCY: "1" },
          { databaseUrl: proxiedUrl(testDatabaseUrl, dbProxy) },
        ),
        { ssrf: PERMISSIVE_SSRF, logger: capture.logger },
      );

      const server = runtime.server;

      if (server === undefined || runtime.worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and worker");
      }

      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `hardening-db-outage-${randomUUID()}@example.com`,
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
      const endpoint = (await endpointResponse.json()) as {
        id: string;
        signing_secret: string;
      };

      const rawPayload = JSON.stringify({ marker: payloadMarker });
      const event = await server.prisma.event.create({
        data: {
          userId: provisioned.user.id,
          type: "order.created",
          payload: { marker: payloadMarker },
          rawPayload,
          deliveries: { create: { endpointId: endpoint.id } },
        },
        include: { deliveries: true },
      });
      const delivery = event.deliveries[0];

      if (delivery === undefined) {
        throw new Error("The fixture did not create a delivery");
      }

      await dbProxy.outage();

      await server.deliveryQueue.enqueueDelivery(delivery.id);
      sweeper = startDeliverySweeper({
        prisma: server.prisma,
        queue: server.deliveryQueue.queue,
        intervalMs: 100,
        staleAfterMs: 0,
        logger: capture.logger,
      });

      const jobFailure = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery job failed" &&
          record.delivery_id === delivery.id,
      );
      expect(jobFailure).toMatchObject({
        job_id: delivery.id,
        delivery_id: delivery.id,
        component: "delivery_worker",
      });
      expect(jobFailure["err"]).toBeDefined();

      const sweepFailure = await waitForLog(
        capture,
        (record) => record.msg === "Delivery sweep failed",
      );
      expect(sweepFailure["sweep_id"]).toMatch(UUID_PATTERN);
      expect(sweepFailure["err"]).toBeDefined();

      const failedRead = await fetch(`${baseUrl}/api/v1/events`, {
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "X-Bootstrap-Key": BOOTSTRAP_API_KEY,
        },
      });
      expectErrorEnvelope(
        failedRead.status,
        Object.fromEntries(failedRead.headers.entries()),
        await failedRead.json(),
        500,
        "internal_error",
        "Internal server error",
      );
      const readRequestId = failedRead.headers.get("x-request-id");

      if (readRequestId === null) {
        throw new Error("The failed API read did not return X-Request-Id");
      }

      const failedWrite = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "order.created",
          payload: { marker: rejectedPayloadMarker },
        }),
      });
      expectErrorEnvelope(
        failedWrite.status,
        Object.fromEntries(failedWrite.headers.entries()),
        await failedWrite.json(),
        500,
        "internal_error",
        "Internal server error",
      );
      const writeRequestId = failedWrite.headers.get("x-request-id");

      if (writeRequestId === null) {
        throw new Error("The failed API write did not return X-Request-Id");
      }

      const readErrorLog = await waitForLog(
        capture,
        (record) =>
          record.msg === "Unhandled request error" &&
          record.request_id === readRequestId,
      );
      expect(readErrorLog).toMatchObject({
        level: 50,
        request_id: readRequestId,
        err: { type: expect.any(String) },
      });
      await waitForLog(
        capture,
        (record) =>
          record.msg === "Unhandled request error" &&
          record.request_id === writeRequestId,
      );

      const readCompletion = await waitForLog(
        capture,
        (record) =>
          record.msg === "request errored" &&
          record.request_id === readRequestId,
      );
      expect(readCompletion).toMatchObject({
        request_id: readRequestId,
        res: { statusCode: 500 },
        req: {
          headers: {
            authorization: REDACTED_VALUE,
            "x-bootstrap-key": REDACTED_VALUE,
          },
        },
      });

      expect(receivedEventIds).toEqual([]);
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "pending", attemptCount: 0 });
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);

      await dbProxy.restore();

      const recoveredDelivery = await waitFor(async () => {
        const current = await prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        });
        return current.status === "success" && current.attemptCount === 1
          ? current
          : undefined;
      }, 15_000);

      expect(recoveredDelivery).toEqual({
        status: "success",
        attemptCount: 1,
      });
      expect(receivedEventIds).toEqual([event.id]);

      const attempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: delivery.id },
      });
      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });

      const recoveredRead = await fetch(`${baseUrl}/api/v1/events`, {
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
        },
      });
      expect(recoveredRead.status).toBe(200);
      const recoveredList = (await recoveredRead.json()) as {
        data: Array<{ id: string }>;
        pagination: { total: number };
      };
      expect(recoveredList.pagination.total).toBe(1);
      expect(recoveredList.data.map((item) => item.id)).toEqual([event.id]);

      await waitForLog(
        capture,
        (record) =>
          record.msg === "Stale delivery re-enqueued" &&
          record.delivery_id === delivery.id &&
          record.job_id === delivery.id,
      );
      const successLog = await waitForLog(
        capture,
        (record) =>
          record.msg === "Delivery succeeded" &&
          record.delivery_id === delivery.id,
      );
      expect(successLog).toMatchObject({
        attempt_id: attempt.id,
        attempt_number: 1,
        delivery_status: "success",
        status_code: 200,
      });

      expectStructuredJson(capture);
      const output = capture.text();
      expect(output).toContain(REDACTED_VALUE);
      expectAbsent(capture, [
        provisioned.plaintextApiKey,
        endpoint.signing_secret,
        BOOTSTRAP_API_KEY,
        payloadMarker,
        rejectedPayloadMarker,
        responseMarker,
        rawPayload,
        databasePassword,
      ]);
    } finally {
      await dbProxy.restore().catch(() => undefined);
      await sweeper?.close().catch(() => undefined);
      await runtime?.close().catch(() => undefined);
      await dbProxy.close().catch(() => undefined);
      await receiver.close();
    }
  });
});

describe("hardening: Redis outage and recovery in the all-in-one runtime", () => {
  it("keeps ingestion at 202, logs redacted dependency errors, and recovers through the sweeper without restart", async () => {
    const capture = createLogCapture();
    const payloadMarker = `redis-outage-payload-${randomUUID()}`;
    const responseMarker = `redis-outage-response-${randomUUID()}`;
    const receivedEventIds: string[] = [];
    const receiver = await startHttpReceiver(async (requestObject, response) => {
      await readRequestBody(requestObject);
      receivedEventIds.push(
        String(requestObject.headers["x-webhook-event-id"] ?? ""),
      );
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(responseMarker);
    });
    const redisProxy = await startTcpOutageProxy("127.0.0.1", 6379);
    let runtime: RunningRuntime | undefined;
    let sweeper: RunningDeliverySweeper | undefined;

    try {
      runtime = await startRuntime(
        testConfig(
          { PROCESS_ROLE: "all", WORKER_CONCURRENCY: "1" },
          { redisUrl: proxiedUrl(testRedisUrl, redisProxy) },
        ),
        { ssrf: PERMISSIVE_SSRF, logger: capture.logger },
      );

      const server = runtime.server;

      if (server === undefined || runtime.worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and worker");
      }

      sweeper = startDeliverySweeper({
        prisma: server.prisma,
        queue: server.deliveryQueue.queue,
        intervalMs: 100,
        staleAfterMs: 0,
        logger: capture.logger,
      });

      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `hardening-redis-outage-${randomUUID()}@example.com`,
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
      const endpoint = (await endpointResponse.json()) as {
        id: string;
        signing_secret: string;
      };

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
          payload: { marker: payloadMarker },
        }),
      });
      expect(eventResponse.status).toBe(202);
      const eventRequestId = eventResponse.headers.get("x-request-id");
      expect(eventRequestId).toMatch(UUID_PATTERN);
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
        request_id: eventRequestId,
        event_id: event.event_id,
      });
      expect(warning["err"]).toBeDefined();

      const storedDelivery = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });
      expect(warning["delivery_id"]).toBe(storedDelivery.id);
      expect(warning["job_id"]).toBe(storedDelivery.id);
      expect(storedDelivery).toMatchObject({
        status: "pending",
        attemptCount: 0,
      });
      await expect(
        prisma.deliveryAttempt.count({
          where: { deliveryId: storedDelivery.id },
        }),
      ).resolves.toBe(0);
      expect(receivedEventIds).toEqual([]);

      const sweepFailure = await waitForLog(
        capture,
        (record) => record.msg === "Delivery sweep failed",
      );
      expect(sweepFailure["sweep_id"]).toMatch(UUID_PATTERN);
      expect(sweepFailure["err"]).toBeDefined();

      const completion = await waitForLog(
        capture,
        (record) =>
          record.msg === "request completed" &&
          record.request_id === eventRequestId,
      );
      expect(completion).toMatchObject({
        request_id: eventRequestId,
        event_id: event.event_id,
        delivery_count: 1,
        res: { statusCode: 202 },
        req: {
          headers: {
            authorization: REDACTED_VALUE,
          },
        },
      });

      await redisProxy.restore();

      const recoveredDelivery = await waitFor(async () => {
        const current = await prisma.delivery.findUniqueOrThrow({
          where: { id: storedDelivery.id },
          select: { status: true, attemptCount: true },
        });
        return current.status === "success" && current.attemptCount === 1
          ? current
          : undefined;
      }, 15_000);

      expect(recoveredDelivery).toEqual({
        status: "success",
        attemptCount: 1,
      });
      expect(receivedEventIds).toEqual([event.event_id]);

      const attempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: storedDelivery.id },
      });
      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });

      const records = capture.records();
      expect(
        records.some(
          (record) =>
            record.component === "redis" ||
            record.component === "delivery_queue" ||
            record.component === "delivery_worker",
        ),
      ).toBe(true);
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
            record.msg === "Delivery succeeded" &&
            record.delivery_id === storedDelivery.id &&
            record.attempt_id === attempt.id,
        ),
      ).toBe(true);

      expectStructuredJson(capture);
      const output = capture.text();
      expect(output).toContain(REDACTED_VALUE);
      expectAbsent(capture, [
        provisioned.plaintextApiKey,
        endpoint.signing_secret,
        BOOTSTRAP_API_KEY,
        payloadMarker,
        responseMarker,
        JSON.stringify({ marker: payloadMarker }),
      ]);
    } finally {
      await redisProxy.restore().catch(() => undefined);
      await sweeper?.close().catch(() => undefined);
      await runtime?.close().catch(() => undefined);
      await redisProxy.close().catch(() => undefined);
      await receiver.close();
    }
  });
});
