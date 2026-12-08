import { createHmac, randomUUID } from "node:crypto";

import { DelayedError, type Job } from "bullmq";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import type { DeliveryJobData } from "../../src/queue/delivery-queue";
import { createDeliveryProcessor, DELIVERY_CLAIM_LEASE_SECONDS } from "../../src/worker/delivery-processor";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { TEST_SECRET_ENCRYPTION_KEY } from "../support/secrets";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const prisma = createPrismaClient();
const RAW_PAYLOAD = '{"hello":"world"}';

interface DeliveryOverrides {
  status?: string;
  attemptCount?: number;
  claimToken?: string | null;
  claimExpiresAt?: Date | null;
  nextAttemptAt?: Date | null;
}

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

async function createDeliveryFixture(
  url: string,
  overrides: DeliveryOverrides = {},
) {
  const user = await prisma.user.create({
    data: { email: `processor-${randomUUID()}@example.com` },
  });

  const signingSecret = generateSigningSecret();
  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url,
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
      payload: { hello: "world" },
      rawPayload: RAW_PAYLOAD,
      deliveries: {
        create: {
          endpointId: endpoint.id,
          status: overrides.status ?? "pending",
          attemptCount: overrides.attemptCount ?? 0,
          claimToken: overrides.claimToken ?? null,
          claimExpiresAt: overrides.claimExpiresAt ?? null,
          nextAttemptAt: overrides.nextAttemptAt ?? null,
        },
      },
    },
    include: { deliveries: true },
  });

  const delivery = event.deliveries[0];

  if (delivery === undefined) {
    throw new Error("The fixture did not create a delivery");
  }

  return { user, endpoint, event, delivery, signingSecret };
}

function createJob(deliveryId: string, token = "worker-token") {
  const moveToDelayed = vi.fn(async () => undefined);
  const job = {
    id: deliveryId,
    data: { deliveryId },
    token,
    moveToDelayed,
  } as unknown as Job<DeliveryJobData>;

  return { job, moveToDelayed };
}

describe("delivery processor claim and status machine", () => {
  it("claims a pending delivery, records the attempt, and clears the claim", async () => {
    const received: {
      body?: string;
      timestamp?: string;
      signature?: string;
    } = {};

    const receiver = await startHttpReceiver(async (request, response) => {
      received.body = await readRequestBody(request);
      received.timestamp = String(request.headers["x-webhook-timestamp"] ?? "");
      received.signature = String(request.headers["x-webhook-signature"] ?? "");
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });

    try {
      const { delivery, signingSecret } = await createDeliveryFixture(
        receiver.url,
      );
      const { job, moveToDelayed } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(received.timestamp).toMatch(/^\d+$/);
      expect(received.signature).toBe(
        createHmac("sha256", Buffer.from(signingSecret, "utf8"))
          .update(`${received.timestamp}.${received.body}`, "utf8")
          .digest("hex"),
      );
      expect(received.body).toBe(RAW_PAYLOAD);

      await expect(
        prisma.deliveryAttempt.findFirstOrThrow({
          where: { deliveryId: delivery.id },
          select: { attemptNumber: true, statusCode: true, classification: true },
        }),
      ).resolves.toEqual({
        attemptNumber: 1,
        statusCode: 200,
        classification: "success",
      });

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: {
            status: true,
            attemptCount: true,
            claimToken: true,
            claimExpiresAt: true,
            nextAttemptAt: true,
          },
        }),
      ).resolves.toEqual({
        status: "success",
        attemptCount: 1,
        claimToken: null,
        claimExpiresAt: null,
        nextAttemptAt: null,
      });
      expect(moveToDelayed).not.toHaveBeenCalled();
    } finally {
      await receiver.close();
    }
  });

  it("does not send while another worker holds a live claim", async () => {
    const requests: string[] = [];
    const receiver = await startHttpReceiver((_request, response) => {
      requests.push("request");
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const claimExpiresAt = new Date(
        Date.now() + DELIVERY_CLAIM_LEASE_SECONDS * 1_000,
      );
      const { delivery } = await createDeliveryFixture(receiver.url, {
        claimToken: "other-worker",
        claimExpiresAt,
      });
      const { job, moveToDelayed } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(requests).toHaveLength(0);
      expect(moveToDelayed).not.toHaveBeenCalled();
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);

      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, claimToken: true },
        }),
      ).resolves.toEqual({ status: "pending", claimToken: "other-worker" });
    } finally {
      await receiver.close();
    }
  });

  it("treats a failed delivery as terminal and never claims it again", async () => {
    const requests: string[] = [];
    const receiver = await startHttpReceiver((_request, response) => {
      requests.push("request");
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url, {
        status: "failed",
        attemptCount: 5,
      });
      const { job, moveToDelayed } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(requests).toHaveLength(0);
      expect(moveToDelayed).not.toHaveBeenCalled();
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(0);
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: "failed", attemptCount: 5 });
    } finally {
      await receiver.close();
    }
  });

  it("moves the job back to its future next_attempt_at instead of sending", async () => {
    const requests: string[] = [];
    const receiver = await startHttpReceiver((_request, response) => {
      requests.push("request");
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const nextAttemptAt = new Date(Date.now() + 10_000);
      const { delivery } = await createDeliveryFixture(receiver.url, {
        status: "retrying",
        attemptCount: 1,
        nextAttemptAt,
      });
      const { job, moveToDelayed } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).rejects.toBeInstanceOf(DelayedError);

      expect(requests).toHaveLength(0);
      expect(moveToDelayed).toHaveBeenCalledWith(
        nextAttemptAt.getTime(),
        "worker-token",
      );
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: { status: true, attemptCount: true, claimToken: true },
        }),
      ).resolves.toEqual({
        status: "retrying",
        attemptCount: 1,
        claimToken: null,
      });
    } finally {
      await receiver.close();
    }
  });

  it("lets only one of two concurrent processors send the request", async () => {
    let received = 0;
    const receiver = await startHttpReceiver(async (_request, response) => {
      received += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const first = createJob(delivery.id, "worker-a");
      const second = createJob(delivery.id, "worker-b");
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(
        Promise.all([processor(first.job), processor(second.job)]),
      ).resolves.toEqual([undefined, undefined]);

      expect(received).toBe(1);
      expect(first.moveToDelayed).not.toHaveBeenCalled();
      expect(second.moveToDelayed).not.toHaveBeenCalled();
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(1);
    } finally {
      await receiver.close();
    }
  });

  it("reclaims a delivery whose claim lease has expired", async () => {
    let received = 0;
    const receiver = await startHttpReceiver((_request, response) => {
      received += 1;
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url, {
        claimToken: "stale-worker",
        claimExpiresAt: new Date(Date.now() - 1_000),
      });
      const { job } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(received).toBe(1);
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId: delivery.id } }),
      ).resolves.toBe(1);
    } finally {
      await receiver.close();
    }
  });

  it("discards the result when another worker takes the claim during the request", async () => {
    let deliveryId = "";

    const receiver = await startHttpReceiver(async (_request, response) => {
      await prisma.delivery.update({
        where: { id: deliveryId },
        data: {
          claimToken: "intruder",
          claimExpiresAt: new Date(
            Date.now() + DELIVERY_CLAIM_LEASE_SECONDS * 1_000,
          ),
        },
      });
      response.writeHead(200);
      response.end("ok");
    });

    try {
      const fixture = await createDeliveryFixture(receiver.url);
      deliveryId = fixture.delivery.id;
      const { job, moveToDelayed } = createJob(deliveryId);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(moveToDelayed).not.toHaveBeenCalled();
      await expect(
        prisma.deliveryAttempt.count({ where: { deliveryId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: deliveryId },
          select: { status: true, claimToken: true },
        }),
      ).resolves.toEqual({ status: "pending", claimToken: "intruder" });
    } finally {
      await receiver.close();
    }
  });

  it("moves the same job to delayed after a retryable failure", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("boom");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const { job, moveToDelayed } = createJob(delivery.id);
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
        ssrf: PERMISSIVE_SSRF,
        retryRandom: () => 1,
      });

      await expect(processor(job)).rejects.toBeInstanceOf(DelayedError);

      const retrying = await prisma.delivery.findUniqueOrThrow({
        where: { id: delivery.id },
        select: {
          status: true,
          attemptCount: true,
          claimToken: true,
          nextAttemptAt: true,
        },
      });

      expect(retrying.status).toBe("retrying");
      expect(retrying.attemptCount).toBe(1);
      expect(retrying.claimToken).toBeNull();
      expect(retrying.nextAttemptAt).not.toBeNull();
      expect(moveToDelayed).toHaveBeenCalledWith(
        retrying.nextAttemptAt!.getTime(),
        "worker-token",
      );
    } finally {
      await receiver.close();
    }
  });

  it("records a blocked target as a terminal ssrf_blocked attempt", async () => {
    let requests = 0;
    const receiver = await startHttpReceiver((_request, response) => {
      requests += 1;
      response.writeHead(200);
      response.end("unused");
    });

    try {
      const { delivery } = await createDeliveryFixture(receiver.url);
      const { job, moveToDelayed } = createJob(delivery.id);
      // No test seam: this exercises the real D14 classifier.
      const processor = createDeliveryProcessor({
        prisma,
        secretEncryptionKey: TEST_SECRET_ENCRYPTION_KEY,
      });

      await expect(processor(job)).resolves.toBeUndefined();

      expect(requests).toBe(0);
      expect(moveToDelayed).not.toHaveBeenCalled();
      await expect(
        prisma.deliveryAttempt.findMany({
          where: { deliveryId: delivery.id },
          select: {
            attemptNumber: true,
            statusCode: true,
            responseBody: true,
            error: true,
            errorCode: true,
            classification: true,
          },
        }),
      ).resolves.toEqual([
        {
          attemptNumber: 1,
          statusCode: null,
          responseBody: null,
          error: "Endpoint URL is not allowed",
          errorCode: "ssrf_blocked",
          classification: "terminal",
        },
      ]);
      await expect(
        prisma.delivery.findUniqueOrThrow({
          where: { id: delivery.id },
          select: {
            status: true,
            attemptCount: true,
            claimToken: true,
            nextAttemptAt: true,
          },
        }),
      ).resolves.toEqual({
        status: "failed",
        attemptCount: 1,
        claimToken: null,
        nextAttemptAt: null,
      });
    } finally {
      await receiver.close();
    }
  });
});
