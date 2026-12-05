import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient } from "../../src/db/client";

const prisma = createPrismaClient();

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

async function seedChain() {
  const user = await prisma.user.create({
    data: { email: `owner-${randomUUID()}@example.com`, name: "Owner" },
  });

  const apiKey = await prisma.apiKey.create({
    data: {
      userId: user.id,
      keyHash: createHash("sha256").update(randomUUID()).digest("hex"),
      prefix: "abcd1234",
      lastFour: "wxyz",
    },
  });

  const endpoint = await prisma.endpoint.create({
    data: {
      userId: user.id,
      url: "https://example.com/webhooks",
      eventTypes: ["order.created"],
      signingSecretCiphertext: "iv:tag:ciphertext",
      secretKeyVersion: 1,
    },
  });

  const event = await prisma.event.create({
    data: {
      userId: user.id,
      type: "order.created",
      payload: { orderId: "ord_1", total: 42, lines: [{ sku: "sku_1", qty: 2 }] },
      rawPayload: '{"orderId":"ord_1","total":42,"lines":[{"sku":"sku_1","qty":2}]}',
    },
  });

  const delivery = await prisma.delivery.create({
    data: { eventId: event.id, endpointId: endpoint.id },
  });

  const attempt = await prisma.deliveryAttempt.create({
    data: {
      deliveryId: delivery.id,
      attemptNumber: 1,
      statusCode: 200,
      responseBody: '{"ok":true}',
      classification: "success",
    },
  });

  return { user, apiKey, endpoint, event, delivery, attempt };
}

beforeEach(truncateAll);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("schema relationships", () => {
  it("stores the full user -> endpoint/event -> delivery -> attempt chain", async () => {
    const seed = await seedChain();

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: seed.user.id },
      include: { apiKeys: true, endpoints: true, events: true },
    });
    expect(user.apiKeys).toHaveLength(1);
    expect(user.endpoints).toHaveLength(1);
    expect(user.events).toHaveLength(1);

    const event = await prisma.event.findUniqueOrThrow({
      where: { id: seed.event.id },
      include: {
        deliveries: { include: { endpoint: true, attempts: true } },
      },
    });
    expect(event.deliveries).toHaveLength(1);
    expect(event.deliveries[0]?.endpoint.id).toBe(seed.endpoint.id);
    expect(event.deliveries[0]?.attempts).toHaveLength(1);
    expect(event.deliveries[0]?.attempts[0]?.deliveryId).toBe(seed.delivery.id);

    const attempt = await prisma.deliveryAttempt.findUniqueOrThrow({
      where: { id: seed.attempt.id },
      include: { delivery: { include: { event: true, endpoint: true } } },
    });
    expect(attempt.delivery.event.id).toBe(seed.event.id);
    expect(attempt.delivery.endpoint.userId).toBe(seed.user.id);
  });

  it("cascades event deletion to deliveries and attempts while keeping the endpoint", async () => {
    const seed = await seedChain();

    await prisma.event.delete({ where: { id: seed.event.id } });

    expect(await prisma.delivery.count()).toBe(0);
    expect(await prisma.deliveryAttempt.count()).toBe(0);
    expect(await prisma.endpoint.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
  });

  it("restricts deleting a user that still owns records", async () => {
    const seed = await seedChain();

    await expect(prisma.user.delete({ where: { id: seed.user.id } })).rejects.toThrow(
      /Foreign key constraint|foreign key constraint/i,
    );
  });

  it("rejects a delivery that references a missing event", async () => {
    const { endpoint } = await seedChain();

    await expect(
      prisma.delivery.create({
        data: { eventId: randomUUID(), endpointId: endpoint.id },
      }),
    ).rejects.toThrow(/Foreign key constraint|foreign key constraint/i);
  });
});

describe("schema constraints", () => {
  it("enforces unique user emails", async () => {
    const { user } = await seedChain();

    await expect(
      prisma.user.create({ data: { email: user.email } }),
    ).rejects.toThrow(/Unique constraint failed|duplicate key value/i);
  });

  it("enforces unique API key hashes", async () => {
    const seed = await seedChain();
    const otherUser = await prisma.user.create({
      data: { email: `other-${randomUUID()}@example.com` },
    });

    await expect(
      prisma.apiKey.create({
        data: {
          userId: otherUser.id,
          keyHash: seed.apiKey.keyHash,
          prefix: "efgh5678",
          lastFour: "abcd",
        },
      }),
    ).rejects.toThrow(/Unique constraint failed|duplicate key value/i);
  });

  it("rejects invalid delivery statuses at the database level", async () => {
    const { event, endpoint } = await seedChain();

    await expect(
      prisma.delivery.create({
        data: { eventId: event.id, endpointId: endpoint.id, status: "bogus" },
      }),
    ).rejects.toThrow(/violates check constraint|check constraint/i);
  });

  it("limits attempt_count to the documented 0..5 range", async () => {
    const { delivery } = await seedChain();

    await expect(
      prisma.delivery.update({
        where: { id: delivery.id },
        data: { attemptCount: 6 },
      }),
    ).rejects.toThrow(/deliveries_attempt_count_check|check constraint/i);
  });

  it("requires claim_token and claim_expires_at to be set together", async () => {
    const { delivery } = await seedChain();

    await expect(
      prisma.delivery.update({
        where: { id: delivery.id },
        data: { claimToken: "worker-1" },
      }),
    ).rejects.toThrow(/deliveries_claim_pair_check|check constraint/i);
  });

  it("enforces unique attempt numbers per delivery", async () => {
    const { delivery } = await seedChain();

    await expect(
      prisma.deliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber: 1,
          classification: "terminal",
        },
      }),
    ).rejects.toThrow(/Unique constraint failed|duplicate key value/i);
  });

  it("limits attempt_number to the documented 1..5 range", async () => {
    const { delivery } = await seedChain();

    await expect(
      prisma.deliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber: 0,
          classification: "terminal",
        },
      }),
    ).rejects.toThrow(/delivery_attempts_attempt_number_check|check constraint/i);
  });

  it("rejects unknown attempt classifications", async () => {
    const { delivery } = await seedChain();

    await expect(
      prisma.deliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber: 2,
          classification: "maybe",
        },
      }),
    ).rejects.toThrow(/delivery_attempts_classification_check|check constraint/i);
  });

  it("caps endpoint event_types at 50 entries", async () => {
    const { user } = await seedChain();

    await expect(
      prisma.endpoint.create({
        data: {
          userId: user.id,
          url: "https://example.com/too-many",
          eventTypes: Array.from({ length: 51 }, (_, index) => `type.${index}`),
          signingSecretCiphertext: "iv:tag:ciphertext",
        },
      }),
    ).rejects.toThrow(/endpoints_event_types_check|check constraint/i);
  });
});

describe("schema data fidelity", () => {
  it("round-trips JSONB payloads and event_types arrays", async () => {
    const seed = await seedChain();

    const event = await prisma.event.findUniqueOrThrow({ where: { id: seed.event.id } });
    expect(event.payload).toEqual({
      orderId: "ord_1",
      total: 42,
      lines: [{ sku: "sku_1", qty: 2 }],
    });
    expect(event.rawPayload).toBe(
      '{"orderId":"ord_1","total":42,"lines":[{"sku":"sku_1","qty":2}]}',
    );

    const endpoint = await prisma.endpoint.findUniqueOrThrow({
      where: { id: seed.endpoint.id },
    });
    expect(endpoint.eventTypes).toEqual(["order.created"]);
    expect(endpoint.isActive).toBe(true);
    expect(endpoint.deletedAt).toBeNull();
  });

  it("supports soft deletion without removing endpoint history", async () => {
    const seed = await seedChain();

    const deleted = await prisma.endpoint.update({
      where: { id: seed.endpoint.id },
      data: { deletedAt: new Date(), isActive: false },
    });

    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(deleted.isActive).toBe(false);
    expect(await prisma.delivery.count({ where: { endpointId: seed.endpoint.id } })).toBe(1);
  });

  it("starts deliveries unclaimed with the documented claim columns", async () => {
    const seed = await seedChain();

    const delivery = await prisma.delivery.findUniqueOrThrow({
      where: { id: seed.delivery.id },
    });
    expect(delivery.status).toBe("pending");
    expect(delivery.attemptCount).toBe(0);
    expect(delivery.claimToken).toBeNull();
    expect(delivery.claimExpiresAt).toBeNull();
    expect(delivery.nextAttemptAt).toBeNull();

    const claimExpiresAt = new Date(Date.now() + 30_000);
    const claimed = await prisma.delivery.update({
      where: { id: delivery.id },
      data: { claimToken: "worker-1", claimExpiresAt },
    });
    expect(claimed.claimToken).toBe("worker-1");
    expect(claimed.claimExpiresAt?.getTime()).toBe(claimExpiresAt.getTime());
  });
});
