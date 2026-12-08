import { randomUUID } from "node:crypto";

import { DelayedError, type Job } from "bullmq";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import type { DeliveryJobData } from "../../src/queue/delivery-queue";
import { createDeliveryProcessor } from "../../src/worker/delivery-processor";
import { RESPONSE_BODY_MAX_BYTES } from "../../src/worker/delivery-request";
import { MAX_DELIVERY_ATTEMPTS } from "../../src/worker/retry-policy";
import { startHttpReceiver } from "../support/http-receiver";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const RAW_PAYLOAD = '{"hello":"world"}';

/**
 * M2.6 failure matrix. Pinning the jitter to a fixed fraction makes the
 * 1s/2s/4s/8s slots observable without waiting for them: each retryable
 * attempt is asserted, then `next_attempt_at` is moved into the past so the
 * next attempt runs immediately through the real D15 claim gate.
 */
const RETRY_RANDOM = 0.5;
const EXPECTED_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000] as const;

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function createDeliveryFixture(url: string) {
  const user = await prisma.user.create({
    data: { email: `failure-${randomUUID()}@example.com` },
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

type DeliveryProcessor = ReturnType<typeof createDeliveryProcessor>;

interface AttemptRun {
  outcome: "retry" | "done";
  moveToDelayed: ReturnType<typeof vi.fn>;
}

function createJob(
  deliveryId: string,
  token: string,
): {
  job: Job<DeliveryJobData>;
  moveToDelayed: ReturnType<typeof vi.fn>;
} {
  const moveToDelayed = vi.fn(async () => undefined);
  const job = {
    id: deliveryId,
    data: { deliveryId },
    token,
    moveToDelayed,
  } as unknown as Job<DeliveryJobData>;

  return { job, moveToDelayed };
}

async function runAttempt(
  processor: DeliveryProcessor,
  deliveryId: string,
  token = "worker-token",
): Promise<AttemptRun> {
  const { job, moveToDelayed } = createJob(deliveryId, token);

  try {
    await processor(job);
    return { outcome: "done", moveToDelayed };
  } catch (error) {
    if (error instanceof DelayedError) {
      return { outcome: "retry", moveToDelayed };
    }

    throw error;
  }
}

/** Reopens the backoff gate so the next attempt can claim immediately. */
async function makeDeliveryDue(deliveryId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "deliveries"
    SET "next_attempt_at" = now() - interval '1 second'
    WHERE "id" = ${deliveryId}::uuid
  `;
}

async function readAttempts(deliveryId: string) {
  return prisma.deliveryAttempt.findMany({
    where: { deliveryId },
    orderBy: { attemptNumber: "asc" },
    select: {
      attemptNumber: true,
      statusCode: true,
      responseBody: true,
      error: true,
      errorCode: true,
      classification: true,
    },
  });
}

async function readDelivery(deliveryId: string) {
  return prisma.delivery.findUniqueOrThrow({
    where: { id: deliveryId },
    select: {
      status: true,
      attemptCount: true,
      claimToken: true,
      nextAttemptAt: true,
    },
  });
}

/**
 * Asserts the committed retry state and that the scheduled gap matches the
 * full-jitter delay for this attempt. `created_at` and `next_attempt_at` are
 * written by the same result transaction, so their difference is the delay.
 */
async function expectRetryScheduled(
  deliveryId: string,
  attemptNumber: number,
  expectedDelayMs: number,
): Promise<void> {
  const delivery = await readDelivery(deliveryId);

  expect(delivery.status).toBe("retrying");
  expect(delivery.attemptCount).toBe(attemptNumber);
  expect(delivery.claimToken).toBeNull();
  expect(delivery.nextAttemptAt).not.toBeNull();

  const attempt = await prisma.deliveryAttempt.findUniqueOrThrow({
    where: {
      deliveryId_attemptNumber: { deliveryId, attemptNumber },
    },
    select: { createdAt: true },
  });

  const scheduledDelayMs =
    delivery.nextAttemptAt!.getTime() - attempt.createdAt.getTime();

  expect(scheduledDelayMs).toBeGreaterThanOrEqual(expectedDelayMs - 100);
  expect(scheduledDelayMs).toBeLessThanOrEqual(expectedDelayMs + 500);
}

/** Runs attempts 1-4 as retries, then attempt 5 as the terminal run. */
async function exhaustRetryableAttempts(
  processor: DeliveryProcessor,
  deliveryId: string,
  assertAttempt: (attemptNumber: number) => Promise<void>,
): Promise<void> {
  for (
    let attemptNumber = 1;
    attemptNumber < MAX_DELIVERY_ATTEMPTS;
    attemptNumber += 1
  ) {
    const run = await runAttempt(processor, deliveryId);

    expect(run.outcome).toBe("retry");
    expect(run.moveToDelayed).toHaveBeenCalledTimes(1);

    await assertAttempt(attemptNumber);
    await expectRetryScheduled(
      deliveryId,
      attemptNumber,
      EXPECTED_RETRY_DELAYS_MS[attemptNumber - 1]!,
    );
    await makeDeliveryDue(deliveryId);
  }

  const finalRun = await runAttempt(processor, deliveryId);

  expect(finalRun.outcome).toBe("done");
  expect(finalRun.moveToDelayed).not.toHaveBeenCalled();
}

async function expectFailed(deliveryId: string): Promise<void> {
  await expect(readDelivery(deliveryId)).resolves.toEqual({
    status: "failed",
    attemptCount: MAX_DELIVERY_ATTEMPTS,
    claimToken: null,
    nextAttemptAt: null,
  });
}

describe("M2.6 delivery failure matrix", () => {
  it("retries a server-down target with 1s/2s/4s/8s backoff and ends failed", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.end("unused");
    });
    const unreachableUrl = receiver.url;
    await receiver.close();

    const { delivery } = await createDeliveryFixture(unreachableUrl);
    const processor = createDeliveryProcessor({
      prisma,
      secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
      ssrf: PERMISSIVE_SSRF,
      retryRandom: () => RETRY_RANDOM,
    });

    await exhaustRetryableAttempts(processor, delivery.id, async () => undefined);

    const attempts = await readAttempts(delivery.id);

    expect(attempts.map((attempt) => attempt.attemptNumber)).toEqual([
      1, 2, 3, 4, 5,
    ]);

    for (const attempt of attempts) {
      expect(attempt.statusCode).toBeNull();
      expect(attempt.responseBody).toBeNull();
      expect(attempt.errorCode).toBe("network_error");
      expect(attempt.classification).toBe("retryable");
      expect(attempt.error).toBeTruthy();
    }

    await expectFailed(delivery.id);
  });

  it("retries timeouts through all five attempts and ends failed", async () => {
    const receiver = await startHttpReceiver(() => {
      // Intentionally never respond; the delivery timeout must fire.
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        requestTimeoutMs: 50,
        retryRandom: () => RETRY_RANDOM,
      });

      await exhaustRetryableAttempts(
        processor,
        delivery.id,
        async (attemptNumber) => {
          const attempt = await prisma.deliveryAttempt.findUniqueOrThrow({
            where: {
              deliveryId_attemptNumber: {
                deliveryId: delivery.id,
                attemptNumber,
              },
            },
            select: {
              statusCode: true,
              error: true,
              errorCode: true,
              classification: true,
            },
          });

          expect(attempt).toEqual({
            statusCode: null,
            error: "Request timed out after 50 ms",
            errorCode: "timeout",
            classification: "retryable",
          });
        },
      );

      const attempts = await readAttempts(delivery.id);

      expect(attempts).toHaveLength(5);
      expect(attempts.map((attempt) => attempt.errorCode)).toEqual([
        "timeout",
        "timeout",
        "timeout",
        "timeout",
        "timeout",
      ]);
      await expectFailed(delivery.id);
    } finally {
      await receiver.close();
    }
  });

  it("retries 5xx responses with the documented backoff and ends failed", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(503, { "Content-Type": "text/plain" });
      response.end("service unavailable");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        retryRandom: () => RETRY_RANDOM,
      });

      await exhaustRetryableAttempts(
        processor,
        delivery.id,
        async (attemptNumber) => {
          const attempt = await prisma.deliveryAttempt.findUniqueOrThrow({
            where: {
              deliveryId_attemptNumber: {
                deliveryId: delivery.id,
                attemptNumber,
              },
            },
            select: {
              statusCode: true,
              responseBody: true,
              error: true,
              errorCode: true,
              classification: true,
            },
          });

          expect(attempt).toEqual({
            statusCode: 503,
            responseBody: "service unavailable",
            error: null,
            errorCode: null,
            classification: "retryable",
          });
        },
      );

      const attempts = await readAttempts(delivery.id);

      expect(attempts).toHaveLength(5);
      await expectFailed(delivery.id);
    } finally {
      await receiver.close();
    }
  });

  it("fails a non-retryable 4xx after a single attempt and never schedules a retry", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(422, { "Content-Type": "text/plain" });
      response.end("unprocessable");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        retryRandom: () => RETRY_RANDOM,
      });

      const run = await runAttempt(processor, delivery.id);

      expect(run.outcome).toBe("done");
      expect(run.moveToDelayed).not.toHaveBeenCalled();

      await expect(readAttempts(delivery.id)).resolves.toEqual([
        {
          attemptNumber: 1,
          statusCode: 422,
          responseBody: "unprocessable",
          error: null,
          errorCode: null,
          classification: "terminal",
        },
      ]);
      await expect(readDelivery(delivery.id)).resolves.toEqual({
        status: "failed",
        attemptCount: 1,
        claimToken: null,
        nextAttemptAt: null,
      });
    } finally {
      await receiver.close();
    }
  });

  it("fails a 3xx redirect after a single attempt and never follows it", async () => {
    let requests = 0;
    const receiver = await startHttpReceiver((_request, response) => {
      requests += 1;
      response.writeHead(302, { Location: "http://127.0.0.1:1/elsewhere" });
      response.end("moved");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        retryRandom: () => RETRY_RANDOM,
      });

      const run = await runAttempt(processor, delivery.id);

      expect(run.outcome).toBe("done");
      expect(run.moveToDelayed).not.toHaveBeenCalled();
      expect(requests).toBe(1);

      await expect(readAttempts(delivery.id)).resolves.toEqual([
        {
          attemptNumber: 1,
          statusCode: 302,
          responseBody: "moved",
          error: null,
          errorCode: null,
          classification: "terminal",
        },
      ]);
      await expect(readDelivery(delivery.id)).resolves.toEqual({
        status: "failed",
        attemptCount: 1,
        claimToken: null,
        nextAttemptAt: null,
      });
    } finally {
      await receiver.close();
    }
  });

  it("executes a failing delivery once when duplicate jobs run concurrently", async () => {
    let received = 0;
    const receiver = await startHttpReceiver(async (_request, response) => {
      received += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      response.writeHead(503, { "Content-Type": "text/plain" });
      response.end("unavailable");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        retryRandom: () => RETRY_RANDOM,
      });
      const first = createJob(delivery.id, "worker-a");
      const second = createJob(delivery.id, "worker-b");

      const results = await Promise.allSettled([
        processor(first.job),
        processor(second.job),
      ]);

      expect(received).toBe(1);

      const rejected = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );

      // The claim winner schedules the retry; the duplicate loses the claim
      // and completes without sending or writing an attempt.
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toBeInstanceOf(DelayedError);
      expect(
        first.moveToDelayed.mock.calls.length +
          second.moveToDelayed.mock.calls.length,
      ).toBe(1);

      const attempts = await readAttempts(delivery.id);

      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({
        attemptNumber: 1,
        statusCode: 503,
        responseBody: "unavailable",
        classification: "retryable",
      });
      await expect(readDelivery(delivery.id)).resolves.toEqual({
        status: "retrying",
        attemptCount: 1,
        claimToken: null,
        nextAttemptAt: expect.any(Date),
      });
    } finally {
      await receiver.close();
    }
  });

  it("stores at most the first 4,096 bytes of an oversized response body", async () => {
    const oversized = "x".repeat(RESPONSE_BODY_MAX_BYTES * 4);
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(oversized);
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      const run = await runAttempt(processor, delivery.id);

      expect(run.outcome).toBe("done");

      const attempt = await prisma.deliveryAttempt.findUniqueOrThrow({
        where: {
          deliveryId_attemptNumber: {
            deliveryId: delivery.id,
            attemptNumber: 1,
          },
        },
        select: {
          statusCode: true,
          responseBody: true,
          classification: true,
        },
      });

      expect(attempt.statusCode).toBe(200);
      expect(attempt.classification).toBe("success");
      expect(attempt.responseBody).toBe(
        oversized.slice(0, RESPONSE_BODY_MAX_BYTES),
      );
      expect(Buffer.byteLength(attempt.responseBody ?? "", "utf8")).toBe(
        RESPONSE_BODY_MAX_BYTES,
      );
      await expect(readDelivery(delivery.id)).resolves.toEqual({
        status: "success",
        attemptCount: 1,
        claimToken: null,
        nextAttemptAt: null,
      });
    } finally {
      await receiver.close();
    }
  });
});
