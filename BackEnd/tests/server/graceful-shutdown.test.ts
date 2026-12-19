import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import { Router } from "express";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadConfig, type ProcessRole } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { provisionUserWithApiKey } from "../../src/provisioning/provision-user";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime, type RunningRuntime } from "../../src/runtime";
import { REDACTED_VALUE } from "../../src/security/redaction";
import { startServer } from "../../src/server";
import {
  installShutdownHandlers,
  type ShutdownSignal,
  type ShutdownSignalTarget,
} from "../../src/shutdown";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { createLogCapture } from "../support/log-capture";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const BOOTSTRAP_API_KEY = "b".repeat(43);
const RAW_PAYLOAD = '{"hello":"world"}';

class FakeSignalTarget extends EventEmitter implements ShutdownSignalTarget {
  exitCode?: string | number | null;

  override on(signal: ShutdownSignal, listener: () => void): this {
    return super.on(signal, listener);
  }

  override off(signal: ShutdownSignal, listener: () => void): this {
    return super.off(signal, listener);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

function testConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    DATABASE_URL: testDatabaseUrl,
    REDIS_URL: testRedisUrl,
    SECRET_ENCRYPTION_KEY: TEST_SECRET_ENCRYPTION_KEY.toString("base64"),
    BOOTSTRAP_API_KEY,
    PORT: "0",
    ALLOW_INSECURE_HTTP: "true",
    ...overrides,
  });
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
      throw new Error("Timed out waiting for the expected state");
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function createDeliveryFixture(url: string) {
  const user = await prisma.user.create({
    data: { email: `shutdown-${randomUUID()}@example.com` },
  });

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

  return { user, endpoint, event, delivery };
}

function fakeRuntime(
  role: ProcessRole,
  onClose: () => Promise<void>,
): {
  role: ProcessRole;
  closeCalls: number;
  close(): Promise<void>;
} {
  const runtime = {
    role,
    closeCalls: 0,
    close() {
      runtime.closeCalls += 1;
      return onClose();
    },
  };
  return runtime;
}

beforeEach(async () => {
  await truncateAll();
  await deliveryQueue.clear();
});

afterAll(async () => {
  await deliveryQueue.close();
  await prisma.$disconnect();
});

describe("shutdown signal handling", () => {
  it("drains once on SIGTERM, ignores a repeated signal, and logs completion", async () => {
    const capture = createLogCapture();
    const target = new FakeSignalTarget();
    const gate = deferred<void>();
    const runtime = fakeRuntime("all", () => gate.promise);
    const controller = installShutdownHandlers({
      runtime,
      logger: capture.logger,
      signalTarget: target,
    });

    try {
      target.emit("SIGTERM");
      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Shutdown signal received"),
        ).toBe(true);
      });

      expect(runtime.closeCalls).toBe(1);
      expect(target.exitCode).toBeUndefined();

      target.emit("SIGTERM");
      expect(runtime.closeCalls).toBe(1);
      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Shutdown already in progress; signal ignored"),
        ).toBe(true);
      });

      gate.resolve();
      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Graceful shutdown completed"),
        ).toBe(true);
      });

      expect(runtime.closeCalls).toBe(1);
      expect(target.exitCode).toBe(0);

      const records = capture.records();
      const received = records.find(
        (record) => record.msg === "Shutdown signal received",
      );
      expect(received).toMatchObject({
        level: 30,
        signal: "SIGTERM",
        process_role: "all",
        component: "shutdown",
      });

      const ignored = records.find(
        (record) => record.msg === "Shutdown already in progress; signal ignored",
      );
      expect(ignored).toMatchObject({
        level: 40,
        signal: "SIGTERM",
        process_role: "all",
        component: "shutdown",
      });

      const completed = records.find(
        (record) => record.msg === "Graceful shutdown completed",
      );
      expect(completed).toMatchObject({
        level: 30,
        signal: "SIGTERM",
        process_role: "all",
        component: "shutdown",
        duration_ms: expect.any(Number),
      });
    } finally {
      controller.uninstall();
    }
  });

  it("also handles SIGINT and removes its listeners on uninstall", async () => {
    const capture = createLogCapture();
    const target = new FakeSignalTarget();
    const runtime = fakeRuntime("api", async () => undefined);
    const controller = installShutdownHandlers({
      runtime,
      logger: capture.logger,
      signalTarget: target,
    });

    expect(target.listenerCount("SIGTERM")).toBe(1);
    expect(target.listenerCount("SIGINT")).toBe(1);

    target.emit("SIGINT");
    await vi.waitFor(() => {
      expect(
        capture
          .records()
          .some(
            (record) =>
              record.msg === "Graceful shutdown completed" &&
              record.signal === "SIGINT",
          ),
      ).toBe(true);
    });
    expect(runtime.closeCalls).toBe(1);
    expect(target.exitCode).toBe(0);

    controller.uninstall();
    expect(target.listenerCount("SIGTERM")).toBe(0);
    expect(target.listenerCount("SIGINT")).toBe(0);

    const linesBefore = capture.lines.length;
    target.emit("SIGTERM");
    target.emit("SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(capture.lines.length).toBe(linesBefore);
    expect(runtime.closeCalls).toBe(1);
  });

  it("logs redacted shutdown failures and sets a failing exit code", async () => {
    const capture = createLogCapture();
    const target = new FakeSignalTarget();
    const apiKey = `whk_${"a".repeat(43)}`;
    const signingSecret = `whsec_${"s".repeat(43)}`;
    const runtime = fakeRuntime("worker", async () => {
      throw new Error(
        `shutdown failed with ${apiKey}, ${signingSecret}, X-Bootstrap-Key: ${BOOTSTRAP_API_KEY}`,
      );
    });
    const controller = installShutdownHandlers({
      runtime,
      logger: capture.logger,
      signalTarget: target,
    });

    try {
      target.emit("SIGTERM");
      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Graceful shutdown failed"),
        ).toBe(true);
      });

      expect(target.exitCode).toBe(1);
      const failure = capture
        .records()
        .find((record) => record.msg === "Graceful shutdown failed");
      expect(failure).toMatchObject({
        level: 50,
        signal: "SIGTERM",
        process_role: "worker",
        component: "shutdown",
        err: { type: "Error" },
      });
      expect(JSON.stringify(failure?.["err"])).toContain(REDACTED_VALUE);

      const output = capture.text();
      expect(output).not.toContain(apiKey);
      expect(output).not.toContain(signingSecret);
      expect(output).not.toContain(BOOTSTRAP_API_KEY);
      expect(output).not.toContain("Graceful shutdown completed");
    } finally {
      controller.uninstall();
    }
  });
});

describe("graceful shutdown", () => {
  it("drains an in-flight HTTP request before closing and rejects new connections immediately", async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    const routes = Router();

    routes.get("/slow", async (_request, response) => {
      entered.resolve();
      await release.promise;
      response.status(200).json({ ok: true });
    });

    const running = await startServer({
      config: testConfig({ PROCESS_ROLE: "api" }),
      routes,
    });

    try {
      const pending = fetch(`http://127.0.0.1:${running.port}/slow`);
      await entered.promise;

      let drained = false;
      const stopping = running.stopHttp().then(() => {
        drained = true;
      });

      await vi.waitFor(() => {
        expect(running.server.listening).toBe(false);
      });
      expect(drained).toBe(false);

      await expect(
        fetch(`http://127.0.0.1:${running.port}/slow`),
      ).rejects.toThrow();

      release.resolve();
      const response = await pending;
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      await stopping;
      expect(drained).toBe(true);

      await Promise.all([running.close(), running.close()]);
      expect(running.server.listening).toBe(false);
      await vi.waitFor(() => {
        expect(running.redis.status).toBe("end");
      });
      expect(running.deliveryQueue.queue.closing).toBeInstanceOf(Promise);
    } finally {
      release.resolve();
      await running.close().catch(() => undefined);
    }
  });

  it("finishes an active delivery during shutdown and delivers queued work after restart with no loss", async () => {
    const firstDeliveryStarted = deferred<void>();
    const releaseFirstDelivery = deferred<void>();
    const receivedEventIds: string[] = [];

    const receiver = await startHttpReceiver(async (request, response) => {
      await readRequestBody(request);
      receivedEventIds.push(String(request.headers["x-webhook-event-id"] ?? ""));

      if (receivedEventIds.length === 1) {
        firstDeliveryStarted.resolve();
        await releaseFirstDelivery.promise;
      }

      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    const first = await createDeliveryFixture(receiver.url);
    const second = await createDeliveryFixture(receiver.url);
    let firstRuntime: RunningRuntime | undefined;
    let secondRuntime: RunningRuntime | undefined;

    try {
      firstRuntime = await startRuntime(
        testConfig({ PROCESS_ROLE: "worker", WORKER_CONCURRENCY: "1" }),
        { ssrf: PERMISSIVE_SSRF },
      );

      await deliveryQueue.enqueueDelivery(first.delivery.id);
      await firstDeliveryStarted.promise;
      await deliveryQueue.enqueueDelivery(second.delivery.id);

      let firstClosed = false;
      const firstClosing = firstRuntime.close().then(() => {
        firstClosed = true;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(firstClosed).toBe(false);
      expect(
        await prisma.deliveryAttempt.count({
          where: { deliveryId: second.delivery.id },
        }),
      ).toBe(0);

      releaseFirstDelivery.resolve();
      await firstClosing;

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: first.delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });

      // The waiting job survives shutdown in Redis and the second delivery is
      // untouched until a new worker starts.
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: second.delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "pending", attemptCount: 0 });

      const queuedJob = await deliveryQueue.queue.getJob(second.delivery.id);
      expect(queuedJob).toBeDefined();
      await expect(queuedJob!.getState()).resolves.toBe("waiting");

      firstRuntime = undefined;

      secondRuntime = await startRuntime(
        testConfig({ PROCESS_ROLE: "worker", WORKER_CONCURRENCY: "1" }),
        { ssrf: PERMISSIVE_SSRF },
      );

      const secondAttempt = await waitFor(() =>
        prisma.deliveryAttempt.findFirst({
          where: { deliveryId: second.delivery.id },
        }),
      );

      expect(secondAttempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: second.delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });

      expect(receivedEventIds.slice().sort()).toEqual(
        [first.event.id, second.event.id].sort(),
      );
      await expect(prisma.deliveryAttempt.count()).resolves.toBe(2);
    } finally {
      releaseFirstDelivery.resolve();
      await firstRuntime?.close().catch(() => undefined);
      await secondRuntime?.close().catch(() => undefined);
      await receiver.close();
    }
  });

  it("stops HTTP and the worker on SIGTERM while an API-triggered delivery is in flight, then closes all resources", async () => {
    const capture = createLogCapture();
    const target = new FakeSignalTarget();
    const deliveryStarted = deferred<void>();
    const releaseDelivery = deferred<void>();
    const payloadMarker = `payload-marker-${randomUUID()}`;

    const receiver = await startHttpReceiver(async (request, response) => {
      await readRequestBody(request);
      deliveryStarted.resolve();
      await releaseDelivery.promise;
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    let runtime: RunningRuntime | undefined;
    let controller: ReturnType<typeof installShutdownHandlers> | undefined;

    try {
      runtime = await startRuntime(
        testConfig({
          PROCESS_ROLE: "all",
          WORKER_CONCURRENCY: "1",
          ALLOW_INSECURE_HTTP: "true",
        }),
        { ssrf: PERMISSIVE_SSRF, logger: capture.logger },
      );

      const server = runtime.server;
      const worker = runtime.worker;

      if (server === undefined || worker === undefined) {
        throw new Error("PROCESS_ROLE=all must start both the API and the worker");
      }

      const provisioned = await provisionUserWithApiKey(server.prisma, {
        email: `shutdown-${randomUUID()}@example.com`,
      });
      const baseUrl = `http://127.0.0.1:${server.port}`;

      const endpointResponse = await fetch(`${baseUrl}/api/v1/endpoints`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: `${receiver.url}/shutdown-hook`,
          event_types: ["order.created"],
        }),
      });
      expect(endpointResponse.status).toBe(201);
      const endpoint = (await endpointResponse.json()) as {
        id: string;
        signing_secret: string;
      };

      const eventResponse = await fetch(`${baseUrl}/api/v1/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provisioned.plaintextApiKey}`,
          "Content-Type": "application/json",
        },
        body: `{"type":"order.created","payload":{"marker":"${payloadMarker}"}}`,
      });
      expect(eventResponse.status).toBe(202);
      const event = (await eventResponse.json()) as { event_id: string };
      const delivery = await prisma.delivery.findFirstOrThrow({
        where: { eventId: event.event_id },
      });

      await deliveryStarted.promise;

      let workerClosed = false;
      worker.worker.once("closed", () => {
        workerClosed = true;
      });
      controller = installShutdownHandlers({
        runtime,
        logger: capture.logger,
        signalTarget: target,
      });

      target.emit("SIGTERM");

      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Shutdown signal received"),
        ).toBe(true);
      });
      await vi.waitFor(() => {
        expect(server.server.listening).toBe(false);
      });

      expect(workerClosed).toBe(false);
      expect(
        capture
          .records()
          .some((record) => record.msg === "Graceful shutdown completed"),
      ).toBe(false);
      await expect(fetch(`${baseUrl}/api/v1/events`)).rejects.toThrow();
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);

      releaseDelivery.resolve();

      await vi.waitFor(
        () => {
          expect(
            capture
              .records()
              .some((record) => record.msg === "Graceful shutdown completed"),
          ).toBe(true);
        },
        { timeout: 10_000 },
      );

      expect(workerClosed).toBe(true);
      await vi.waitFor(() => {
        expect(server.redis.status).toBe("end");
      });
      expect(server.deliveryQueue.queue.closing).toBeInstanceOf(Promise);
      expect(target.exitCode).toBe(0);

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "success", attemptCount: 1 });
      const attempt = await prisma.deliveryAttempt.findFirstOrThrow({
        where: { deliveryId: delivery.id },
      });
      expect(attempt).toMatchObject({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });

      const records = capture.records();
      expect(
        records.find((record) => record.msg === "Shutdown signal received"),
      ).toMatchObject({
        signal: "SIGTERM",
        process_role: "all",
        component: "shutdown",
      });
      expect(
        records.find((record) => record.msg === "Graceful shutdown completed"),
      ).toMatchObject({
        signal: "SIGTERM",
        process_role: "all",
        component: "shutdown",
        duration_ms: expect.any(Number),
      });
      expect(
        records.some(
          (record) =>
            record.msg === "Delivery succeeded" &&
            record.delivery_id === delivery.id &&
            record.attempt_id === attempt.id,
        ),
      ).toBe(true);

      const output = capture.text();
      for (const forbidden of [
        provisioned.plaintextApiKey,
        endpoint.signing_secret,
        BOOTSTRAP_API_KEY,
        payloadMarker,
      ]) {
        expect(output).not.toContain(forbidden);
      }

      runtime = undefined;
    } finally {
      releaseDelivery.resolve();
      controller?.uninstall();
      await runtime?.close().catch(() => undefined);
      await receiver.close();
    }
  });
});
