import { randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { hashApiKey } from "../../src/auth/api-key";
import { createPrismaClient } from "../../src/db/client";
import { createApp } from "../../src/http/app";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const deliveryQueue = { enqueueDelivery: async () => undefined };

const API_KEY_COLUMNS = [
  "id",
  "user_id",
  "prefix",
  "last_four",
  "created_at",
];

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(truncateAll);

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

async function provision(
  email = "api-keys@example.com",
): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

function adminRequest() {
  return request(apiApp())
    .post("/api/v1/api-keys")
    .set("X-Bootstrap-Key", bootstrapApiKey)
    .set("Content-Type", "application/json");
}

function adminGet(query = "") {
  return request(apiApp())
    .get(`/api/v1/api-keys${query}`)
    .set("X-Bootstrap-Key", bootstrapApiKey);
}

function adminDelete(id: string) {
  return request(apiApp())
    .delete(`/api/v1/api-keys/${id}`)
    .set("X-Bootstrap-Key", bootstrapApiKey);
}

function createKey(userId: unknown, extra: Record<string, unknown> = {}) {
  return adminRequest().send(JSON.stringify({ user_id: userId, ...extra }));
}

describe("POST /api/v1/api-keys", () => {
  it("creates a key for the explicit target user and returns the plaintext once", async () => {
    const provisioned = await provision();

    const response = await createKey(provisioned.user.id);

    expect(response.status).toBe(201);
    expect(Object.keys(response.body)).toEqual([
      ...API_KEY_COLUMNS,
      "api_key",
    ]);
    expect(response.body).toMatchObject({
      user_id: provisioned.user.id,
      prefix: response.body.api_key.slice("whk_".length, "whk_".length + 8),
      last_four: response.body.api_key.slice(-4),
    });
    expect(response.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(response.body.api_key).toMatch(/^whk_[A-Za-z0-9_-]{43}$/);
    expect(response.body.created_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(response.body).not.toHaveProperty("key_hash");

    const plaintextKey = response.body.api_key as string;
    const stored = await prisma.apiKey.findUniqueOrThrow({
      where: { id: response.body.id },
    });
    expect(stored.userId).toBe(provisioned.user.id);
    expect(stored.keyHash).toBe(hashApiKey(plaintextKey));
    expect(stored.prefix).toBe(plaintextKey.slice(4, 12));
    expect(stored.lastFour).toBe(plaintextKey.slice(-4));
    expect(stored.keyHash).not.toBe(plaintextKey);

    const rawRows = await prisma.$queryRaw<{ row: string }[]>`
      SELECT row_to_json(k)::text AS row FROM "api_keys" k WHERE k."id" = ${stored.id}::uuid
    `;
    expect(rawRows[0]?.row).toBeDefined();
    expect(rawRows[0]?.row).not.toContain(plaintextKey);

    const lookup = await prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(plaintextKey) },
      select: { id: true },
    });
    expect(lookup?.id).toBe(response.body.id);
  });

  it("allows the new key to authenticate user routes immediately", async () => {
    const provisioned = await provision();
    const created = await createKey(provisioned.user.id);
    const newKey = created.body.api_key as string;

    const response = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${newKey}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it("rejects missing and malformed target user IDs", async () => {
    const provisioned = await provision();

    for (const body of [
      {},
      { user_id: null },
      { user_id: 42 },
      { user_id: "not-a-uuid" },
    ]) {
      const response = await adminRequest().send(JSON.stringify(body));

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    expect(
      await prisma.apiKey.count({ where: { userId: provisioned.user.id } }),
    ).toBe(1);
  });

  it("returns 404 when the target user does not exist", async () => {
    const response = await createKey(randomUUID());

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("not_found");
    expect(await prisma.apiKey.count()).toBe(0);
  });

  it("rejects unknown and client-supplied key metadata fields", async () => {
    const provisioned = await provision();
    const plaintext = `whk_${"a".repeat(43)}`;

    for (const extra of [
      { key: plaintext },
      { api_key: plaintext },
      { key_hash: hashApiKey(plaintext) },
      { prefix: "abcdefgh" },
      { last_four: "wxyz" },
      { id: randomUUID() },
      { created_at: "2026-12-18T00:00:00.000Z" },
      { user_id: provisioned.user.id, unknown: true },
    ]) {
      const response = await adminRequest().send(
        JSON.stringify({
          user_id: provisioned.user.id,
          ...extra,
        }),
      );

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
      expect(JSON.stringify(response.body)).not.toContain(plaintext);
    }

    expect(await prisma.apiKey.count()).toBe(1);
  });

  it("requires the bootstrap key and rejects user keys with 403", async () => {
    const provisioned = await provision();

    const missing = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));
    const wrong = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", "c".repeat(43))
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));
    const userHeader = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", provisioned.plaintextApiKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));
    const userBearer = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));

    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe("unauthorized");
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("unauthorized");
    expect(userHeader.status).toBe(403);
    expect(userHeader.body.error.code).toBe("forbidden");
    expect(userBearer.status).toBe(403);
    expect(userBearer.body.error.code).toBe("forbidden");
    expect(
      await prisma.apiKey.count({ where: { userId: provisioned.user.id } }),
    ).toBe(1);
  });
});

describe("GET /api/v1/api-keys", () => {
  it("lists every user's keys with pagination and no secrets", async () => {
    const first = await provision("first@example.com");
    const second = await provision("second@example.com");
    const created = await createKey(first.user.id);
    const createdKey = created.body.api_key as string;
    const createdId = created.body.id as string;

    await prisma.apiKey.update({
      where: { id: first.apiKey.id },
      data: { createdAt: new Date("2026-12-10T00:00:00.000Z") },
    });
    await prisma.apiKey.update({
      where: { id: createdId },
      data: { createdAt: new Date("2026-12-12T00:00:00.000Z") },
    });
    await prisma.apiKey.update({
      where: { id: second.apiKey.id },
      data: { createdAt: new Date("2026-12-11T00:00:00.000Z") },
    });

    const response = await adminGet();

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ limit: 20, offset: 0, total: 3 });
    expect(response.body.data.map((item: { id: string }) => item.id)).toEqual([
      createdId,
      second.apiKey.id,
      first.apiKey.id,
    ]);
    for (const item of response.body.data) {
      expect(Object.keys(item)).toEqual([...API_KEY_COLUMNS]);
      expect(item).not.toHaveProperty("api_key");
      expect(item).not.toHaveProperty("key_hash");
      expect(item).not.toHaveProperty("keyHash");
    }
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(createdKey);
    expect(serialized).not.toContain(first.plaintextApiKey);
    expect(serialized).not.toContain(second.plaintextApiKey);
    expect(serialized).not.toContain(hashApiKey(createdKey));
  });

  it("applies limit and offset with the D17 envelope", async () => {
    const provisioned = await provision();
    const timestamps = [
      "2026-12-10T00:00:00.000Z",
      "2026-12-11T00:00:00.000Z",
      "2026-12-12T00:00:00.000Z",
    ];
    for (const timestamp of timestamps) {
      const response = await createKey(provisioned.user.id);
      expect(response.status).toBe(201);
      await prisma.apiKey.update({
        where: { id: response.body.id },
        data: { createdAt: new Date(timestamp) },
      });
    }
    await prisma.apiKey.update({
      where: { id: provisioned.apiKey.id },
      data: { createdAt: new Date("2026-12-09T00:00:00.000Z") },
    });

    const response = await adminGet("?limit=2&offset=1");

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ limit: 2, offset: 1, total: 4 });
    expect(response.body.data).toHaveLength(2);
    expect(response.body.data[0].created_at).toBe(
      "2026-12-11T00:00:00.000Z",
    );
    expect(response.body.data[1].created_at).toBe(
      "2026-12-10T00:00:00.000Z",
    );
  });

  it("returns the empty D34 list envelope when no keys exist", async () => {
    await prisma.apiKey.deleteMany();

    const response = await adminGet();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it("validates limit and offset query parameters", async () => {
    for (const query of [
      "?limit=0",
      "?limit=101",
      "?limit=2.5",
      "?limit=abc",
      "?offset=-1",
      "?offset=1.5",
    ]) {
      const response = await adminGet(query);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }
  });

  it("requires the bootstrap key and rejects user keys with 403", async () => {
    const provisioned = await provision();

    const missing = await request(apiApp()).get("/api/v1/api-keys");
    const wrong = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", "c".repeat(43));
    const userHeader = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", provisioned.plaintextApiKey);
    const userBearer = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe("unauthorized");
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("unauthorized");
    expect(userHeader.status).toBe(403);
    expect(userHeader.body.error.code).toBe("forbidden");
    expect(userBearer.status).toBe(403);
    expect(userBearer.body.error.code).toBe("forbidden");
  });
});

describe("DELETE /api/v1/api-keys/:id", () => {
  it("hard-deletes a key and stops accepting it immediately (D16/D24)", async () => {
    const provisioned = await provision();
    const created = await createKey(provisioned.user.id);
    const newKey = created.body.api_key as string;

    const before = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${newKey}`);
    expect(before.status).toBe(200);

    const deleted = await adminDelete(created.body.id);

    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe("");
    expect(await prisma.apiKey.findUnique({ where: { id: created.body.id } })).toBeNull();
    expect(
      await prisma.user.findUnique({ where: { id: provisioned.user.id } }),
    ).not.toBeNull();

    const after = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${newKey}`);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe("unauthorized");

    const listed = await adminGet();
    expect(listed.body.pagination.total).toBe(1);
    expect(JSON.stringify(listed.body)).not.toContain(created.body.id);

    // The original provisioned key remains valid for the same user.
    const original = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
    expect(original.status).toBe(200);
  });

  it("rotates a key by creating a replacement and deleting the old key (D24)", async () => {
    const provisioned = await provision();

    const replacement = await createKey(provisioned.user.id);
    expect(replacement.status).toBe(201);
    const replacementKey = replacement.body.api_key as string;
    expect(replacementKey).not.toBe(provisioned.plaintextApiKey);

    // Both keys authenticate until the old one is deleted.
    const oldKeyBefore = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
    const replacementBefore = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${replacementKey}`);
    expect(oldKeyBefore.status).toBe(200);
    expect(replacementBefore.status).toBe(200);

    const deleted = await adminDelete(provisioned.apiKey.id);
    expect(deleted.status).toBe(204);

    const oldKeyAfter = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
    expect(oldKeyAfter.status).toBe(401);
    expect(oldKeyAfter.body.error.code).toBe("unauthorized");

    const replacementAfter = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${replacementKey}`);
    expect(replacementAfter.status).toBe(200);
  });

  it("returns 404 for repeated, unknown, and already-deleted IDs", async () => {
    const provisioned = await provision();

    const deleted = await adminDelete(provisioned.apiKey.id);
    expect(deleted.status).toBe(204);

    const repeated = await adminDelete(provisioned.apiKey.id);
    const unknown = await adminDelete(randomUUID());

    for (const response of [repeated, unknown]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("not_found");
    }
  });

  it("returns 400 validation_error for malformed path IDs", async () => {
    const response = await adminDelete("not-a-uuid");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
  });

  it("requires the bootstrap key and rejects user keys with 403", async () => {
    const provisioned = await provision();

    const missing = await request(apiApp()).delete(
      `/api/v1/api-keys/${provisioned.apiKey.id}`,
    );
    const wrong = await request(apiApp())
      .delete(`/api/v1/api-keys/${provisioned.apiKey.id}`)
      .set("X-Bootstrap-Key", "c".repeat(43));
    const userHeader = await request(apiApp())
      .delete(`/api/v1/api-keys/${provisioned.apiKey.id}`)
      .set("X-Bootstrap-Key", provisioned.plaintextApiKey);
    const userBearer = await request(apiApp())
      .delete(`/api/v1/api-keys/${provisioned.apiKey.id}`)
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(userHeader.status).toBe(403);
    expect(userBearer.status).toBe(403);
    expect(
      await prisma.apiKey.findUnique({ where: { id: provisioned.apiKey.id } }),
    ).not.toBeNull();
  });
});
