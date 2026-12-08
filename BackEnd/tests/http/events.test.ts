import { randomBytes } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import { createApp, MAX_REQUEST_BODY_BYTES } from "../../src/http/app";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";
import {
  DELIVERY_JOB_NAME,
  DeliveryQueue,
} from "../../src/queue/delivery-queue";
import { testRedisUrl } from "../setup/env";
import { PUBLIC_LOOKUP } from "../support/ssrf";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const deliveryQueue = new DeliveryQueue(testRedisUrl);
const ENDPOINT_URL = "https://example.com/webhooks";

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

function apiApp(
  queue: Pick<DeliveryQueue, "enqueueDelivery"> = deliveryQueue,
): ReturnType<typeof createApp> {
  return createApp({
    api: {
      prisma,
      bootstrapApiKey,
      secretEncryptionKey,
      allowInsecureHttp: false,
      deliveryQueue: queue,
      ssrf: { lookup: PUBLIC_LOOKUP },
    },
  });
}

async function provision(email = "events@example.com"): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

async function createEndpoint(
  provisioned: ProvisionedUser,
  body: Record<string, unknown>,
): Promise<string> {
  const response = await request(apiApp())
    .post("/api/v1/endpoints")
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
    .set("Content-Type", "application/json")
    .send(JSON.stringify(body));

  expect(response.status).toBe(201);
  return response.body.id as string;
}

function postEvent(
  provisioned: ProvisionedUser,
  body: unknown,
  options: {
    queue?: Pick<DeliveryQueue, "enqueueDelivery">;
    contentType?: string | null;
  } = {},
) {
  const httpRequest = request(apiApp(options.queue))
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

  if (options.contentType !== null) {
    httpRequest.set("Content-Type", options.contentType ?? "application/json");
  }

  return httpRequest.send(
    typeof body === "string" ? body : JSON.stringify(body),
  );
}

describe("POST /api/v1/events", () => {
  it("stores the event, fans out to matching endpoints, and enqueues one job per delivery", async () => {
    const provisioned = await provision();
    const other = await provision("other-events@example.com");

    const first = await createEndpoint(provisioned, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });
    const second = await createEndpoint(provisioned, {
      url: "https://example.com/second",
      event_types: ["order.shipped", "order.created"],
    });
    await createEndpoint(provisioned, {
      url: "https://example.com/unmatched",
      event_types: ["order.shipped"],
    });
    const inactive = await createEndpoint(provisioned, {
      url: "https://example.com/inactive",
      event_types: ["order.created"],
      is_active: false,
    });
    const deleted = await createEndpoint(provisioned, {
      url: "https://example.com/deleted",
      event_types: ["order.created"],
    });
    await prisma.endpoint.update({
      where: { id: deleted },
      data: { deletedAt: new Date() },
    });
    await createEndpoint(other, {
      url: "https://example.com/other-owner",
      event_types: ["order.created"],
    });

    const payloadText = `{ "amount" : 10, "note": "exact bytes" }`;
    const response = await postEvent(
      provisioned,
      `{"type":"order.created","payload":${payloadText}}`,
    );

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      event_id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      delivery_count: 2,
    });

    const event = await prisma.event.findUniqueOrThrow({
      where: { id: response.body.event_id },
    });
    expect(event.userId).toBe(provisioned.user.id);
    expect(event.type).toBe("order.created");
    expect(event.payload).toEqual({ amount: 10, note: "exact bytes" });
    expect(event.rawPayload).toBe(payloadText);

    const deliveries = await prisma.delivery.findMany({
      where: { eventId: event.id },
    });
    expect(deliveries).toHaveLength(2);
    expect(deliveries.map((delivery) => delivery.endpointId).sort()).toEqual(
      [first, second].sort(),
    );
    for (const delivery of deliveries) {
      expect(delivery.status).toBe("pending");
      expect(delivery.attemptCount).toBe(0);
      expect(delivery.claimToken).toBeNull();
      expect(delivery.claimExpiresAt).toBeNull();
      expect(delivery.nextAttemptAt).toBeNull();

      const job = await deliveryQueue.queue.getJob(delivery.id);
      expect(job).toBeDefined();
      expect(job?.name).toBe(DELIVERY_JOB_NAME);
      expect(job?.data).toEqual({ deliveryId: delivery.id });
    }

    // Inactive, soft-deleted, unmatched, and other-owner endpoints are skipped.
    expect(deliveries.map((delivery) => delivery.endpointId)).not.toContain(
      inactive,
    );
  });

  it("stores the event with zero deliveries when no endpoint matches", async () => {
    const provisioned = await provision();
    await createEndpoint(provisioned, {
      url: ENDPOINT_URL,
      event_types: ["order.shipped"],
    });

    const response = await postEvent(provisioned, {
      type: "order.created",
      payload: { amount: 10 },
    });

    expect(response.status).toBe(202);
    expect(response.body.delivery_count).toBe(0);
    expect(await prisma.event.count()).toBe(1);
    expect(await prisma.delivery.count()).toBe(0);
    expect(await deliveryQueue.queue.getJob(response.body.event_id)).toBeUndefined();
  });

  it("trims the event type and matches case-sensitively", async () => {
    const provisioned = await provision();
    await createEndpoint(provisioned, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const differentCase = await postEvent(provisioned, {
      type: "  Order.Created  ",
      payload: {},
    });

    expect(differentCase.status).toBe(202);
    expect(differentCase.body.delivery_count).toBe(0);
    expect(
      (await prisma.event.findUniqueOrThrow({
        where: { id: differentCase.body.event_id },
      })).type,
    ).toBe("Order.Created");

    const matchingCase = await postEvent(provisioned, {
      type: "  order.created  ",
      payload: {},
    });

    expect(matchingCase.status).toBe(202);
    expect(matchingCase.body.delivery_count).toBe(1);
  });

  it("accepts an array payload and preserves its exact text", async () => {
    const provisioned = await provision();
    await createEndpoint(provisioned, {
      url: ENDPOINT_URL,
      event_types: ["batch.created"],
    });

    const payloadText = `[ 1, {"two": 2}, [3] ]`;
    const response = await postEvent(
      provisioned,
      `{"type":"batch.created","payload":${payloadText}}`,
    );

    expect(response.status).toBe(202);
    expect(response.body.delivery_count).toBe(1);

    const event = await prisma.event.findUniqueOrThrow({
      where: { id: response.body.event_id },
    });
    expect(event.payload).toEqual([1, { two: 2 }, [3]]);
    expect(event.rawPayload).toBe(payloadText);
  });

  it.each([
    ["a missing type", { payload: {} }],
    ["an empty type", { type: "   ", payload: {} }],
    ["an overlong type", { type: "a".repeat(101), payload: {} }],
    ["a missing payload", { type: "order.created" }],
    ["a null payload", { type: "order.created", payload: null }],
    ["a string payload", { type: "order.created", payload: "text" }],
    ["a top-level array", []],
    ["null", null],
  ])("rejects %s with validation_error", async (_label, body) => {
    const provisioned = await provision();

    const response = await postEvent(provisioned, body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(await prisma.event.count()).toBe(0);
    expect(await prisma.delivery.count()).toBe(0);
  });

  it("rejects client-supplied identifiers, ownership, timestamps, and secrets", async () => {
    const provisioned = await provision();

    for (const field of [
      "id",
      "event_id",
      "user_id",
      "created_at",
      "updated_at",
      "secret",
      "signing_secret",
      "signing_secret_ciphertext",
    ]) {
      const response = await postEvent(provisioned, {
        type: "order.created",
        payload: {},
        [field]: "client-supplied",
      });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    expect(await prisma.event.count()).toBe(0);
  });

  it("rejects non-JSON media types with 415", async () => {
    const provisioned = await provision();

    const responses = await Promise.all([
      postEvent(
        provisioned,
        { type: "order.created", payload: {} },
        { contentType: "text/plain" },
      ),
      postEvent(
        provisioned,
        { type: "order.created", payload: {} },
        { contentType: "application/x-www-form-urlencoded" },
      ),
      postEvent(
        provisioned,
        { type: "order.created", payload: {} },
        { contentType: null },
      ),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(415);
      expect(response.body.error.code).toBe("unsupported_media_type");
    }

    expect(await prisma.event.count()).toBe(0);
  });

  it("maps malformed JSON to validation_error", async () => {
    const provisioned = await provision();

    const response = await postEvent(provisioned, '{"type":"order.created",');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(await prisma.event.count()).toBe(0);
  });

  it("rejects bodies larger than 1 MiB with 413", async () => {
    const provisioned = await provision();
    const body = `{"type":"order.created","payload":{"data":"${"a".repeat(
      MAX_REQUEST_BODY_BYTES,
    )}"}}`;

    const response = await postEvent(provisioned, body);

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("payload_too_large");
    expect(await prisma.event.count()).toBe(0);
  });

  it("requires a valid user API key", async () => {
    const response = await request(apiApp()).post("/api/v1/events").send({
      type: "order.created",
      payload: {},
    });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
    expect(await prisma.event.count()).toBe(0);
  });

  it("still returns 202 and keeps the delivery when enqueue fails", async () => {
    const provisioned = await provision();
    await createEndpoint(provisioned, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const failingQueue = {
      enqueueDelivery: async (): Promise<void> => {
        throw new Error("queue unavailable");
      },
    };

    const response = await postEvent(
      provisioned,
      { type: "order.created", payload: { amount: 10 } },
      { queue: failingQueue },
    );

    expect(response.status).toBe(202);
    expect(response.body.delivery_count).toBe(1);

    const deliveries = await prisma.delivery.findMany();
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.status).toBe("pending");
    expect(await deliveryQueue.queue.getJob(deliveries[0]!.id)).toBeUndefined();
  });
});
