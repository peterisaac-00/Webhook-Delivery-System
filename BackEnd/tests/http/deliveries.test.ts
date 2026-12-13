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
  createdAt?: Date;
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
      ...(options.createdAt === undefined
        ? {}
        : { createdAt: options.createdAt }),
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

function getDeliveries(provisioned: ProvisionedUser, query = "") {
  return request(apiApp())
    .get(`/api/v1/deliveries${query}`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

function getAttempts(
  provisioned: ProvisionedUser,
  deliveryId: string,
  query = "",
) {
  return request(apiApp())
    .get(`/api/v1/deliveries/${deliveryId}/attempts${query}`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

function postRetry(provisioned: ProvisionedUser, deliveryId: string) {
  return request(apiApp())
    .post(`/api/v1/deliveries/${deliveryId}/retry`)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

describe("GET /api/v1/deliveries", () => {
  it("lists only the caller's deliveries newest first in the D34 envelope", async () => {
    const owner = await provision();
    const other = await provision("other-list-deliveries@example.com");
    const base = Date.now() - 60_000;

    const oldest = await createDeliveryFixture(owner, {
      status: "pending",
      createdAt: new Date(base),
    });
    const middle = await createDeliveryFixture(owner, {
      status: "retrying",
      attemptCount: 2,
      createdAt: new Date(base + 1_000),
    });
    const newest = await createDeliveryFixture(owner, {
      status: "success",
      attemptCount: 1,
      createdAt: new Date(base + 2_000),
    });
    await createDeliveryFixture(other, {
      status: "failed",
      attemptCount: 5,
      createdAt: new Date(base + 3_000),
    });

    const response = await getDeliveries(owner);

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(["data", "pagination"]);
    expect(response.body.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 3,
    });
    expect(
      response.body.data.map((delivery: { id: string }) => delivery.id),
    ).toEqual([newest.delivery.id, middle.delivery.id, oldest.delivery.id]);
    for (const delivery of response.body.data) {
      expect(Object.keys(delivery).sort()).toEqual(DELIVERY_COLUMNS);
    }
    expect(response.body.data[0]).toEqual({
      id: newest.delivery.id,
      event_id: newest.delivery.eventId,
      endpoint_id: newest.delivery.endpointId,
      status: "success",
      attempt_count: 1,
      created_at: newest.delivery.createdAt.toISOString(),
      updated_at: newest.delivery.updatedAt.toISOString(),
    });
    expect(JSON.stringify(response.body)).not.toContain(other.user.id);
  });

  it("filters by status and reports the filtered total", async () => {
    const owner = await provision();
    const other = await provision("other-filter-deliveries@example.com");
    const base = Date.now() - 60_000;
    const mk = (
      provisioned: ProvisionedUser,
      status: string,
      index: number,
    ) =>
      createDeliveryFixture(provisioned, {
        status,
        createdAt: new Date(base + index * 1_000),
      });

    const pendingOne = await mk(owner, "pending", 0);
    const success = await mk(owner, "success", 1);
    const pendingTwo = await mk(owner, "pending", 2);
    const failed = await mk(owner, "failed", 3);
    await mk(other, "failed", 4);

    const failedPage = await getDeliveries(owner, "?status=failed");
    expect(failedPage.status).toBe(200);
    expect(failedPage.body.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 1,
    });
    expect(failedPage.body.data.map((delivery: { id: string }) => delivery.id))
      .toEqual([failed.delivery.id]);

    const pendingPage = await getDeliveries(owner, "?status=pending");
    expect(pendingPage.status).toBe(200);
    expect(pendingPage.body.pagination.total).toBe(2);
    expect(
      pendingPage.body.data.map((delivery: { id: string }) => delivery.id),
    ).toEqual([pendingTwo.delivery.id, pendingOne.delivery.id]);

    const successPage = await getDeliveries(
      owner,
      "?status=success&limit=1&offset=0",
    );
    expect(successPage.status).toBe(200);
    expect(successPage.body.pagination).toEqual({
      limit: 1,
      offset: 0,
      total: 1,
    });
    expect(successPage.body.data.map((delivery: { id: string }) => delivery.id))
      .toEqual([success.delivery.id]);
  });

  it("applies limit and offset and reports the unpaginated total", async () => {
    const owner = await provision();
    const base = Date.now() - 60_000;
    const deliveries = await Promise.all(
      [0, 1, 2, 3, 4].map((index) =>
        createDeliveryFixture(owner, {
          createdAt: new Date(base + index * 1_000),
        }),
      ),
    );
    const newestFirst = deliveries
      .slice()
      .sort(
        (left, right) =>
          right.delivery.createdAt.getTime() -
          left.delivery.createdAt.getTime(),
      );

    const page = await getDeliveries(owner, "?limit=2&offset=1");

    expect(page.status).toBe(200);
    expect(page.body.pagination).toEqual({ limit: 2, offset: 1, total: 5 });
    expect(page.body.data.map((delivery: { id: string }) => delivery.id)).toEqual(
      [newestFirst[1]!.delivery.id, newestFirst[2]!.delivery.id],
    );

    const pastEnd = await getDeliveries(owner, "?limit=2&offset=10");

    expect(pastEnd.status).toBe(200);
    expect(pastEnd.body.data).toEqual([]);
    expect(pastEnd.body.pagination).toEqual({
      limit: 2,
      offset: 10,
      total: 5,
    });
  });

  it("returns an empty page when the caller has no deliveries", async () => {
    const owner = await provision();

    const response = await getDeliveries(owner);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it("hides deliveries whose event or endpoint belongs to another user", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");
    await createDeliveryFixture(owner, { endpointUserId: other.user.id });

    const ownerPage = await getDeliveries(owner);
    const otherPage = await getDeliveries(other);

    expect(ownerPage.status).toBe(200);
    expect(ownerPage.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
    expect(otherPage.status).toBe(200);
    expect(otherPage.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it.each([
    ["limit=0", "?limit=0"],
    ["limit above the maximum", "?limit=101"],
    ["a fractional limit", "?limit=2.5"],
    ["a non-numeric limit", "?limit=abc"],
    ["a negative offset", "?offset=-1"],
    ["a fractional offset", "?offset=1.5"],
  ])("rejects %s with validation_error", async (_label, query) => {
    const owner = await provision();

    const response = await getDeliveries(owner, query);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
  });

  it.each(["?status=unknown", "?status=Pending", "?status=pending,failed"])(
    "rejects an undocumented status filter %s with validation_error",
    async (query) => {
      const owner = await provision();

      const response = await getDeliveries(owner, query);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
      expect(response.body.error.details.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "status" })]),
      );
    },
  );

  it("requires a valid user API key", async () => {
    const unauthenticated = await request(apiApp()).get("/api/v1/deliveries");
    const bootstrap = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${bootstrapApiKey}`);

    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe("unauthorized");
    expect(bootstrap.status).toBe(403);
    expect(bootstrap.body.error.code).toBe("forbidden");
  });
});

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

  it("applies the documented attempts window and reports the total", async () => {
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

    const page = await getAttempts(owner, delivery.id, "?limit=2&offset=1");

    expect(page.status).toBe(200);
    expect(page.body.pagination).toEqual({ limit: 2, offset: 1, total: 5 });
    expect(
      page.body.data.map(
        (attempt: { attempt_number: number }) => attempt.attempt_number,
      ),
    ).toEqual([4, 3]);

    const pastEnd = await getAttempts(owner, delivery.id, "?limit=2&offset=10");

    expect(pastEnd.status).toBe(200);
    expect(pastEnd.body.data).toEqual([]);
    expect(pastEnd.body.pagination).toEqual({
      limit: 2,
      offset: 10,
      total: 5,
    });
  });

  it.each([
    ["limit=0", "?limit=0"],
    ["limit above the maximum", "?limit=101"],
    ["a fractional limit", "?limit=2.5"],
    ["a non-numeric limit", "?limit=abc"],
    ["a negative offset", "?offset=-1"],
    ["a fractional offset", "?offset=1.5"],
  ])("rejects attempts query %s with validation_error", async (_label, query) => {
    const owner = await provision();
    const { delivery } = await createDeliveryFixture(owner);

    const response = await getAttempts(owner, delivery.id, query);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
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
