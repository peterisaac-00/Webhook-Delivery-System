import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env";
import { DeliveryQueue } from "../../src/queue/delivery-queue";
import { startRuntime } from "../../src/runtime";
import type { RunningDeliveryWorker } from "../../src/worker/delivery-worker";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";

const deliveryQueue = new DeliveryQueue(testRedisUrl);

function testConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    DATABASE_URL: testDatabaseUrl,
    REDIS_URL: testRedisUrl,
    SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    BOOTSTRAP_API_KEY: "b".repeat(43),
    PORT: "0",
    ...overrides,
  });
}

function requireWorker(worker: RunningDeliveryWorker | undefined): RunningDeliveryWorker {
  if (worker === undefined) {
    throw new Error("Expected the runtime to start a worker");
  }
  return worker;
}

async function waitForCompletion(worker: RunningDeliveryWorker): Promise<void> {
  const completed = new Promise<void>((resolve) => {
    worker.worker.once("completed", () => resolve());
  });

  await deliveryQueue.enqueueDelivery(randomUUID());
  await completed;
}

beforeEach(async () => {
  await deliveryQueue.clear();
});

afterAll(async () => {
  await deliveryQueue.close();
});

describe("startRuntime", () => {
  it("starts only the API when PROCESS_ROLE=api", async () => {
    const runtime = await startRuntime(testConfig({ PROCESS_ROLE: "api" }));

    try {
      expect(runtime.role).toBe("api");
      expect(runtime.server).toBeDefined();
      expect(runtime.worker).toBeUndefined();

      const response = await fetch(
        `http://127.0.0.1:${runtime.server?.port ?? 0}/api/v1/does-not-exist`,
      );

      expect(response.status).toBe(404);
    } finally {
      await runtime.close();
    }

    await expect(runtime.close()).resolves.toBeUndefined();
  });

  it("starts only the worker when PROCESS_ROLE=worker", async () => {
    const runtime = await startRuntime(testConfig({ PROCESS_ROLE: "worker" }));

    try {
      expect(runtime.role).toBe("worker");
      expect(runtime.server).toBeUndefined();
      expect(runtime.worker).toBeDefined();

      await waitForCompletion(requireWorker(runtime.worker));
    } finally {
      await runtime.close();
    }
  });

  it("starts the API and worker when PROCESS_ROLE=all", async () => {
    const runtime = await startRuntime(
      testConfig({ PROCESS_ROLE: "all", WORKER_CONCURRENCY: "2" }),
    );

    try {
      expect(runtime.role).toBe("all");
      expect(runtime.server).toBeDefined();
      expect(runtime.worker).toBeDefined();

      const response = await fetch(
        `http://127.0.0.1:${runtime.server?.port ?? 0}/api/v1/does-not-exist`,
      );

      expect(response.status).toBe(404);

      await waitForCompletion(requireWorker(runtime.worker));
    } finally {
      await runtime.close();
    }
  });
});
