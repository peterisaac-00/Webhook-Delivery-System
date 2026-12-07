import { randomBytes } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { createApp } from "../../src/http/app";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const enqueuedDeliveryIds: string[] = [];
let failEnqueue = false;
const deliveryQueue = {
  enqueueDelivery: async (deliveryId: string) => {
    if (failEnqueue) {
      throw new Error("queue unavailable");
    }
    enqueuedDeliveryIds.push(deliveryId);
  },
};

const ATTEMPT_COLUMNS = [
  "attempt_number",
  "classification",
  "created_at",
  "delivery_id",
  "error",
  "id",
  "response_body",
  "status_code",
];

const DELIVERY_COLUMNS = [
  "attempt_count",
  "created_at",
  "endpoint_id",
  "event_id",
  "id",
  "status",
  "updated_at",
];

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(async () => {
  await truncateAll();
  enqueuedDeliveryIds.length = 0;
  failEnqueue = false;
});

afterAll(async () => {
  await prisma.$disconnect();
});

function apiApp(): ReturnType<typeof createApp> {
  return createApp({
    api: {
      prisma,
      bootstrapApiKey,
      secretEncryptionKey,
      allowInsecureHttp: false,
      deliveryQueue,
    },
  });
}

async function provision(email = "deliveries@example.com"): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

interface DeliveryFixtureOptions {
  /** Defaults to the event owner; a different user breaks endpoint ownership. */
  endpointUserId?: string;
  status?: string;
  attemptCount?: number;
  attempts?: Array<{
    attemptNumber: number;
    statusCode: number | null;
    responseBody: string | null;
    error: string | null;
    errorCode: string | null;
    classification: string;
    createdAt: Date;
  }>;
}

async function createDeliveryFixture(
  owner: ProvisionedUser,
  options: DeliveryFixtureOptions = {},
) {
  const endpoint = await prisma.endpoint.create({
    data: {
      userId: options.endpointUserId ?? owner.user.id,
      url: "https://example.com/webhooks",
      eventTypes: ["order.created"],
      signingSecretCiphertext: encryptSigningSecret(
        generateSigningSecret(),
        secretEncryptionKey,
      ),
    },
  });

  const event = await prisma.event.create({
    data: {
      userId: owner.user.id,
      type: "order.created",
      payload: { hello: "world" },
      rawPayload: '{"hello":"world"}',
    },
  });

  const delivery = await prisma.delivery.create({
    data: {
      eventId: event.id,
      endpointId: endpoint.id,
      status: options.status ?? "pending",
      attemptCount: options.attemptCount ?? 0,
      ...(options.attempts === undefined
        ? {}
        : { attempts: { create: options.attempts } }),
    },
  });

  return { endpoint, event, delivery };
}

function getDelivery(provisioned: ProvisionedUser, deliveryId: string) {
  return request(apiApp())
    .get(`/api/v1/deliveries/${deliveryId}`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

function getAttempts(provisioned: ProvisionedUser, deliveryId: string) {
  return request(apiApp())
    .get(`/api/v1/deliveries/${deliveryId}/attempts`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

function postRetry(provisioned: ProvisionedUser, deliveryId: string) {
  return request(apiApp())
    .post(`/api/v1/deliveries/${deliveryId}/retry`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

describe("GET /api/v1/deliveries/:id", () => {
  it("returns a terminal failed delivery and its five attempts for inspection", async () => {
    const owner = await provision();
    const base = Date.now() - 10_000;
    const attempts = [1, 2, 3, 4, 5].map((attemptNumber) => ({
      attemptNumber,
      statusCode: 503,
      responseBody: "unavailable",
      error: null,
      errorCode: null,
      classification: "retryable",
      createdAt: new Date(base + attemptNumber * 1_000),
    }));
    const { delivery } = await createDeliveryFixture(owner, {
      status: "failed",
      attemptCount: 5,
      attempts,
    });

    const detail = await getDelivery(owner, delivery.id);

    expect(detail.status).toBe(200);
    expect(Object.keys(detail.body).sort()).toEqual(DELIVERY_COLUMNS);
    expect(detail.body).toEqual({
      id: delivery.id,
      event_id: delivery.eventId,
      endpoint_id: delivery.endpointId,
      status: "failed",
      attempt_count: 5,
      created_at: delivery.createdAt.toISOString(),
      updated_at: delivery.updatedAt.toISOString(),
    });

    const attemptResponse = await getAttempts(owner, delivery.id);

    expect(attemptResponse.status).toBe(200);
    expect(attemptResponse.body.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 5,
    });
    // D17: lists order by created_at DESC, id DESC.
    expect(
      attemptResponse.body.data.map(
        (attempt: { attempt_number: number }) => attempt.attempt_number,
      ),
    ).toEqual([5, 4, 3, 2, 1]);
    expect(Object.keys(attemptResponse.body.data[0]).sort()).toEqual(
      ATTEMPT_COLUMNS,
    );
    expect(attemptResponse.body.data[0]).not.toHaveProperty("error_code");
    expect(attemptResponse.body.data[0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      delivery_id: delivery.id,
      attempt_number: 5,
      status_code: 503,
      response_body: "unavailable",
      error: null,
      classification: "retryable",
      created_at: new Date(base + 5_000).toISOString(),
    });
  });

  it("returns the current status for a delivery that is still in flight", async () => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner, {
      status: "retrying",
      attemptCount: 2,
    });

    const response = await getDelivery(owner, delivery.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: delivery.id,
      status: "retrying",
      attempt_count: 2,
    });
  });

  it("returns an empty attempts window when nothing has been attempted", async () => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner);

    const response = await getAttempts(owner, delivery.id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it("returns 404 for a delivery owned by another user", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");
    const { delivery } = await createDeliveryFixture(owner);

    const detail = await getDelivery(other, delivery.id);
    const attempts = await getAttempts(other, delivery.id);

    expect(detail.status).toBe(404);
    expect(detail.body.error.code).toBe("not_found");
    expect(attempts.status).toBe(404);
    expect(attempts.body.error.code).toBe("not_found");
  });

  it("returns 404 when the endpoint belongs to another user", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");
    const { delivery } = await createDeliveryFixture(owner, {
      endpointUserId: other.user.id,
    });

    const response = await getDelivery(owner, delivery.id);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("not_found");
  });

  it("returns 404 for an unknown delivery", async () => {
    const owner = await provision();

    const detail = await getDelivery(owner, "00000000-0000-4000-8000-000000000000");
    const attempts = await getAttempts(
      owner,
      "00000000-0000-4000-8000-000000000000",
    );

    expect(detail.status).toBe(404);
    expect(detail.body.error.code).toBe("not_found");
    expect(attempts.status).toBe(404);
    expect(attempts.body.error.code).toBe("not_found");
  });

  it("rejects malformed delivery IDs with validation_error", async () => {
    const owner = await provision();

    const detail = await getDelivery(owner, "not-a-uuid");
    const attempts = await getAttempts(owner, "not-a-uuid");

    for (const response of [detail, attempts]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
      expect(response.body.error.details.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "id" })]),
      );
    }
  });

  it("requires a valid user API key", async () => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner);

    const detail = await request(apiApp()).get(
      `/api/v1/deliveries/${delivery.id}`,
    );
    const attempts = await request(apiApp()).get(
      `/api/v1/deliveries/${delivery.id}/attempts`,
    );

    expect(detail.status).toBe(401);
    expect(detail.body.error.code).toBe("unauthorized");
    expect(attempts.status).toBe(401);
    expect(attempts.body.error.code).toBe("unauthorized");
  });
});

describe("POST /api/v1/deliveries/:id/retry", () => {
  it("creates and enqueues a fresh delivery cycle for a failed delivery", async () => {
    const owner = await provision();
    const attempts = [1, 2, 3, 4, 5].map((attemptNumber) => ({
      attemptNumber,
      statusCode: 503,
      responseBody: "unavailable",
      error: null,
      errorCode: null,
      classification: "retryable",
      createdAt: new Date(),
    }));
    const { delivery } = await createDeliveryFixture(owner, {
      status: "failed",
      attemptCount: 5,
      attempts,
    });

    const response = await postRetry(owner, delivery.id);

    expect(response.status).toBe(201);
    expect(Object.keys(response.body)).toEqual(["delivery_id"]);
    const retryDeliveryId = response.body.delivery_id as string;
    expect(retryDeliveryId).toMatch(/^[0-9a-f-]{36}$/);
    expect(retryDeliveryId).not.toBe(delivery.id);
    expect(enqueuedDeliveryIds).toEqual([retryDeliveryId]);

    // D12: the original stays failed with its full history for audit.
    await expect(
      prisma.delivery.findUniqueOrThrow({
        where: { id: delivery.id },
        select: {
          status: true,
          attemptCount: true,
          eventId: true,
          endpointId: true,
          updatedAt: true,
          _count: { select: { attempts: true } },
        },
      }),
    ).resolves.toEqual({
      status: "failed",
      attemptCount: 5,
      eventId: delivery.eventId,
      endpointId: delivery.endpointId,
      updatedAt: delivery.updatedAt,
      _count: { attempts: 5 },
    });

    // D15: a manual retry starts at attempt_count 0 with no claim or backoff.
    await expect(
      prisma.delivery.findUniqueOrThrow({
        where: { id: retryDeliveryId },
        select: {
          status: true,
          attemptCount: true,
          eventId: true,
          endpointId: true,
          claimToken: true,
          claimExpiresAt: true,
          nextAttemptAt: true,
          _count: { select: { attempts: true } },
        },
      }),
    ).resolves.toEqual({
      status: "pending",
      attemptCount: 0,
      eventId: delivery.eventId,
      endpointId: delivery.endpointId,
      claimToken: null,
      claimExpiresAt: null,
      nextAttemptAt: null,
      _count: { attempts: 0 },
    });
  });

  it("rejects deliveries that are not failed", async () => {
    const owner = await provision();

    for (const status of ["pending", "retrying", "success"]) {
      const { delivery } = await createDeliveryFixture(owner, { status });

      const response = await postRetry(owner, delivery.id);

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("conflict");
      await expect(
        prisma.delivery.count({ where: { eventId: delivery.eventId } }),
      ).resolves.toBe(1);
    }

    expect(enqueuedDeliveryIds).toEqual([]);
  });

  it("returns 404 for a delivery owned by another user", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");
    const { delivery } = await createDeliveryFixture(owner, {
      status: "failed",
      attemptCount: 5,
    });

    const response = await postRetry(other, delivery.id);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("not_found");
    await expect(
      prisma.delivery.count({ where: { eventId: delivery.eventId } }),
    ).resolves.toBe(1);
    expect(enqueuedDeliveryIds).toEqual([]);
  });

  it("returns 404 when the endpoint belongs to another user", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");
    const { delivery } = await createDeliveryFixture(owner, {
      endpointUserId: other.user.id,
      status: "failed",
      attemptCount: 5,
    });

    const response = await postRetry(owner, delivery.id);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("not_found");
    expect(enqueuedDeliveryIds).toEqual([]);
  });

  it("returns 404 for an unknown delivery and 400 for a malformed ID", async () => {
    const owner = await provision();

    const unknown = await postRetry(
      owner,
      "00000000-0000-4000-8000-000000000000",
    );
    const malformed = await postRetry(owner, "not-a-uuid");

    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("not_found");
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("validation_error");
    expect(malformed.body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "id" })]),
    );
    expect(enqueuedDeliveryIds).toEqual([]);
  });

  it("requires a valid user API key", async () => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner, {
      status: "failed",
      attemptCount: 5,
    });

    const response = await request(apiApp()).post(
      `/api/v1/deliveries/${delivery.id}/retry`,
    );

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
    await expect(
      prisma.delivery.count({ where: { eventId: delivery.eventId } }),
    ).resolves.toBe(1);
  });

  it("returns the new delivery ID even when enqueue fails", async () => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner, {
      status: "failed",
      attemptCount: 5,
    });
    failEnqueue = true;

    const response = await postRetry(owner, delivery.id);

    expect(response.status).toBe(201);
    expect(enqueuedDeliveryIds).toEqual([]);
    await expect(
      prisma.delivery.findUniqueOrThrow({
        where: { id: response.body.delivery_id },
        select: { status: true, attemptCount: true },
      }),
    ).resolves.toEqual({ status: "pending", attemptCount: 0 });
  });
});
