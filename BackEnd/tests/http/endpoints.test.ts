import { randomBytes } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import { decryptSigningSecret } from "../../src/endpoints/signing-secret";
import { createApp } from "../../src/http/app";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";
import type { SsrfOptions } from "../../src/security/ssrf";
import { PUBLIC_LOOKUP, staticLookup } from "../support/ssrf";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const ENDPOINT_URL = "https://example.com/webhooks";
const deliveryQueue = { enqueueDelivery: async () => undefined };

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(truncateAll);

afterAll(async () => {
  await prisma.$disconnect();
});

function apiApp(
  allowInsecureHttp = false,
  ssrf: SsrfOptions = { lookup: PUBLIC_LOOKUP },
): ReturnType<typeof createApp> {
  return createApp({
    api: {
      prisma,
      bootstrapApiKey,
      secretEncryptionKey,
      allowInsecureHttp,
      deliveryQueue,
      ssrf,
    },
  });
}

async function provision(email = "endpoints@example.com"): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

function postEndpoint(
  provisioned: ProvisionedUser,
  body: unknown,
  allowInsecureHttp = false,
  ssrf: SsrfOptions = { lookup: PUBLIC_LOOKUP },
) {
  return request(apiApp(allowInsecureHttp, ssrf))
    .post("/api/v1/endpoints")
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
    .set("Content-Type", "application/json")
    .send(JSON.stringify(body));
}

describe("POST /api/v1/endpoints", () => {
  it("creates an endpoint and returns the signing secret exactly once", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(provisioned, { url: ENDPOINT_URL });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      url: ENDPOINT_URL,
      is_active: true,
      event_types: [],
    });
    expect(response.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(response.body.signing_secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(response.body.created_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(response.body.updated_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(response.body).not.toHaveProperty("user_id");
    expect(response.body).not.toHaveProperty("signing_secret_ciphertext");
    expect(response.body).not.toHaveProperty("secret_key_version");
    expect(response.body).not.toHaveProperty("deleted_at");

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: response.body.id },
    });
    expect(stored.userId).toBe(provisioned.user.id);
    expect(stored.url).toBe(ENDPOINT_URL);
    expect(stored.isActive).toBe(true);
    expect(stored.eventTypes).toEqual([]);
    expect(stored.deletedAt).toBeNull();
    expect(stored.secretKeyVersion).toBe(1);
    expect(stored.signingSecretCiphertext).toMatch(
      /^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/,
    );
    expect(stored.signingSecretCiphertext).not.toContain(response.body.signing_secret);
    expect(
      decryptSigningSecret(stored.signingSecretCiphertext, secretEncryptionKey),
    ).toBe(response.body.signing_secret);

    const rawRows = await prisma.$queryRaw<{ row: string }[]>`
      SELECT row_to_json(e)::text AS row FROM "endpoints" e WHERE e."id" = ${stored.id}::uuid
    `;
    expect(rawRows[0]?.row).toBeDefined();
    expect(rawRows[0]?.row).not.toContain(response.body.signing_secret);
  });

  it("stores is_active=false and trimmed, de-duplicated event types", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(provisioned, {
      url: `  ${ENDPOINT_URL}  `,
      is_active: false,
      event_types: [" order.created ", "order.created", " order.shipped "],
    });

    expect(response.status).toBe(201);
    expect(response.body.url).toBe(ENDPOINT_URL);
    expect(response.body.is_active).toBe(false);
    expect(response.body.event_types).toEqual(["order.created", "order.shipped"]);

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: response.body.id },
    });
    expect(stored.isActive).toBe(false);
    expect(stored.eventTypes).toEqual(["order.created", "order.shipped"]);
  });

  it("generates a unique secret for every endpoint", async () => {
    const provisioned = await provision();

    const first = await postEndpoint(provisioned, { url: ENDPOINT_URL });
    const second = await postEndpoint(provisioned, {
      url: "https://example.com/second",
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.signing_secret).not.toBe(second.body.signing_secret);

    const stored = await prisma.endpoint.findMany({ orderBy: { createdAt: "asc" } });
    expect(stored).toHaveLength(2);
    expect(stored[0]?.signingSecretCiphertext).not.toBe(
      stored[1]?.signingSecretCiphertext,
    );
  });

  it("derives the owner from the API key and rejects user_id in the body", async () => {
    const owner = await provision("owner@example.com");
    const other = await provision("other@example.com");

    const response = await postEndpoint(owner, {
      url: ENDPOINT_URL,
      user_id: other.user.id,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("rejects client-supplied secret fields", async () => {
    const provisioned = await provision();

    for (const field of [
      "signing_secret",
      "secret",
      "signing_secret_ciphertext",
      "secret_key_version",
    ]) {
      const response = await postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        [field]: "client-supplied",
      });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("requires a valid user API key", async () => {
    const response = await request(apiApp())
      .post("/api/v1/endpoints")
      .send({ url: ENDPOINT_URL });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it.each([
    ["a relative URL", "/webhooks"],
    ["a bare hostname", "example.com/webhooks"],
    ["a non-http scheme", "ftp://example.com/webhooks"],
    ["embedded credentials", "https://user:password@example.com/webhooks"],
    ["a fragment", "https://example.com/webhooks#section"],
    ["plain http when disabled", "http://example.com/webhooks"],
    ["an empty value", "   "],
    ["an oversized URL", `https://example.com/${"a".repeat(2030)}`],
  ])("rejects %s with validation_error", async (_label, url) => {
    const provisioned = await provision();

    const response = await postEndpoint(provisioned, { url });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(response.body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "url" })]),
    );
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("accepts a URL at the 2048-character limit", async () => {
    const provisioned = await provision();
    const url = `https://example.com/${"a".repeat(2048 - "https://example.com/".length)}`;

    expect(url).toHaveLength(2048);

    const response = await postEndpoint(provisioned, { url });

    expect(response.status).toBe(201);
    expect(response.body.url).toBe(url);
  });

  it("accepts plain http only when ALLOW_INSECURE_HTTP is enabled", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(
      provisioned,
      { url: "http://example.com:4000/webhooks" },
      true,
    );

    expect(response.status).toBe(201);
    expect(response.body.url).toBe("http://example.com:4000/webhooks");
  });

  it("blocks loopback, private, link-local, and unspecified DNS answers", async () => {
    const provisioned = await provision();

    for (const [address, category] of [
      ["127.0.0.1", "loopback"],
      ["10.1.2.3", "private"],
      ["172.16.5.4", "private"],
      ["192.168.1.10", "private"],
      ["169.254.10.10", "link-local"],
      ["0.0.0.0", "unspecified"],
      ["::1", "loopback"],
      ["fc00::1", "private"],
      ["fe80::1", "link-local"],
      ["::", "unspecified"],
      ["::ffff:127.0.0.1", "loopback"],
      ["::127.0.0.1", "loopback"],
    ] as const) {
      const response = await postEndpoint(
        provisioned,
        { url: ENDPOINT_URL },
        false,
        { lookup: staticLookup([{ address, family: address.includes(":") ? 6 : 4 }]) },
      );

      expect(response.status).toBe(400);
      expect(response.body.error).toEqual({
        code: "ssrf_blocked",
        message: "Endpoint URL is not allowed",
        details: { category },
      });
      expect(JSON.stringify(response.body)).not.toContain(address);
    }

    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("fails closed when a mixed DNS answer contains any blocked address", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(
      provisioned,
      { url: ENDPOINT_URL },
      false,
      {
        lookup: staticLookup([
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.7", family: 4 },
        ]),
      },
    );

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
      details: { category: "private" },
    });
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("blocks an IPv6 literal without asking the resolver", async () => {
    const provisioned = await provision();
    let lookups = 0;

    const response = await postEndpoint(
      provisioned,
      { url: "https://[::1]/webhooks" },
      false,
      {
        lookup: async () => {
          lookups += 1;
          return [];
        },
      },
    );

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("ssrf_blocked");
    expect(lookups).toBe(0);
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("blocks localhost even when insecure http is enabled", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(
      provisioned,
      { url: "http://localhost:4000/webhooks" },
      true,
      { lookup: staticLookup([{ address: "127.0.0.1", family: 4 }]) },
    );

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("ssrf_blocked");
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("returns validation_error when DNS resolution fails", async () => {
    const provisioned = await provision();

    const response = await postEndpoint(
      provisioned,
      { url: ENDPOINT_URL },
      false,
      {
        lookup: async () => {
          throw new Error("ENOTFOUND");
        },
      },
    );

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: "validation_error",
      message: "Request validation failed",
      details: {
        issues: [
          expect.objectContaining({
            path: "url",
            code: "custom",
          }),
        ],
      },
    });
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("rejects invalid event_types and is_active values", async () => {
    const provisioned = await provision();

    const responses = await Promise.all([
      postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        is_active: "yes",
      }),
      postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        event_types: "order.created",
      }),
      postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        event_types: ["   "],
      }),
      postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        event_types: ["a".repeat(101)],
      }),
      postEndpoint(provisioned, {
        url: ENDPOINT_URL,
        event_types: Array.from({ length: 51 }, (_, index) => `type.${index}`),
      }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    expect(await prisma.endpoint.count()).toBe(0);
  });

  it("rejects request bodies that are not objects", async () => {
    const provisioned = await provision();

    for (const body of [[], null, "endpoint", 42]) {
      const response = await postEndpoint(provisioned, body);

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    expect(await prisma.endpoint.count()).toBe(0);
  });
});

const ENDPOINT_RESPONSE_KEYS = [
  "created_at",
  "event_types",
  "id",
  "is_active",
  "updated_at",
  "url",
] as const;

async function createEndpoint(
  provisioned: ProvisionedUser,
  body: Record<string, unknown> = { url: ENDPOINT_URL },
): Promise<Record<string, unknown>> {
  const response = await postEndpoint(provisioned, body);
  expect(response.status).toBe(201);
  return response.body as Record<string, unknown>;
}

type UserRequestMethod = "get" | "post" | "patch" | "delete";

function userRequest(
  provisioned: ProvisionedUser,
  method: UserRequestMethod,
  path: string,
) {
  return request(apiApp())
    [method](path)
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
}

describe("GET /api/v1/endpoints", () => {
  it("lists only the caller's non-deleted endpoints in D34 shape", async () => {
    const owner = await provision("owner-endpoints@example.com");
    const other = await provision("other-endpoints@example.com");
    const first = await createEndpoint(owner, { url: ENDPOINT_URL });
    const second = await createEndpoint(owner, {
      url: "https://example.com/second",
      is_active: false,
      event_types: ["order.created"],
    });
    await createEndpoint(other, { url: "https://example.com/other" });

    await prisma.endpoint.update({
      where: { id: first.id as string },
      data: { deletedAt: new Date(), isActive: false },
    });

    const response = await userRequest(owner, "get", "/api/v1/endpoints");

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({
      limit: 20,
      offset: 0,
      total: 1,
    });
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      id: second.id,
      url: "https://example.com/second",
      is_active: false,
      event_types: ["order.created"],
    });
    expect(Object.keys(response.body.data[0]).sort()).toEqual(
      [...ENDPOINT_RESPONSE_KEYS].sort(),
    );
    expect(response.body.data[0]).not.toHaveProperty("user_id");
    expect(response.body.data[0]).not.toHaveProperty("signing_secret");
    expect(response.body.data[0]).not.toHaveProperty("deleted_at");
    expect(JSON.stringify(response.body)).not.toContain("whsec_");
  });

  it("orders newest first and applies the pagination window to the total", async () => {
    const owner = await provision();
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    const ids: string[] = [];

    for (let index = 0; index < 3; index += 1) {
      const endpoint = await createEndpoint(owner, {
        url: `https://example.com/${index}`,
      });
      ids.push(endpoint.id as string);
      await prisma.endpoint.update({
        where: { id: endpoint.id as string },
        data: { createdAt: new Date(base + index * 1_000) },
      });
    }

    const response = await userRequest(owner, "get",
      "/api/v1/endpoints?limit=2&offset=1",
    );

    expect(response.status).toBe(200);
    expect(response.body.data.map((item: { id: string }) => item.id)).toEqual([
      ids[1],
      ids[0],
    ]);
    expect(response.body.pagination).toEqual({
      limit: 2,
      offset: 1,
      total: 3,
    });
  });

  it("returns an empty D34 envelope when the caller has no endpoints", async () => {
    const owner = await provision();

    const response = await userRequest(owner, "get", "/api/v1/endpoints");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it.each(["limit=0", "limit=101", "limit=2.5", "limit=abc", "offset=-1", "offset=1.5"])(
    "rejects invalid pagination %s",
    async (query) => {
      const owner = await provision();

      const response = await userRequest(owner, "get",
        `/api/v1/endpoints?${query}`,
      );

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    },
  );

  it("requires a user key and rejects the bootstrap key with 403", async () => {
    const provisioned = await provision();

    const missing = await request(apiApp()).get("/api/v1/endpoints");
    const bootstrap = await request(apiApp())
      .get("/api/v1/endpoints")
      .set("Authorization", `Bearer ${bootstrapApiKey}`);

    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe("unauthorized");
    expect(bootstrap.status).toBe(403);
    expect(bootstrap.body.error.code).toBe("forbidden");
  });
});

describe("GET /api/v1/endpoints/:id", () => {
  it("returns the owner's endpoint without secret or internal fields", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const response = await userRequest(owner, "get",
      `/api/v1/endpoints/${created.id}`,
    );

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(
      [...ENDPOINT_RESPONSE_KEYS].sort(),
    );
    expect(response.body).toMatchObject({
      id: created.id,
      url: ENDPOINT_URL,
      is_active: true,
      event_types: ["order.created"],
    });
    expect(response.body).not.toHaveProperty("signing_secret");
    expect(response.body).not.toHaveProperty("signing_secret_ciphertext");
    expect(response.body).not.toHaveProperty("secret_key_version");
  });

  it("returns 404 for another user's endpoint, an unknown ID, and a soft-deleted endpoint", async () => {
    const owner = await provision("detail-owner@example.com");
    const other = await provision("detail-other@example.com");
    const created = await createEndpoint(owner);

    const crossUser = await userRequest(other, "get",
      `/api/v1/endpoints/${created.id}`,
    );

    await prisma.endpoint.update({
      where: { id: created.id as string },
      data: { deletedAt: new Date(), isActive: false },
    });
    const deleted = await userRequest(owner, "get",
      `/api/v1/endpoints/${created.id}`,
    );
    const unknown = await userRequest(owner, "get",
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000",
    );

    for (const response of [crossUser, deleted, unknown]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: "not_found", message: "Endpoint not found" },
      });
    }
  });

  it("rejects a malformed ID with validation_error", async () => {
    const owner = await provision();

    const response = await userRequest(owner, "get",
      "/api/v1/endpoints/not-a-uuid",
    );

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(response.body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "id" })]),
    );
  });

  it("requires a user key", async () => {
    const response = await request(apiApp()).get(
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000",
    );

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });
});

describe("PATCH /api/v1/endpoints/:id", () => {
  it("updates url, is_active, and normalized event_types without exposing the secret", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });
    const before = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });

    const response = await userRequest(owner, "patch", `/api/v1/endpoints/${created.id}`)
      .send({
        url: "https://example.com/updated",
        is_active: false,
        event_types: [" order.shipped ", "order.shipped", "order.created"],
      });

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(
      [...ENDPOINT_RESPONSE_KEYS].sort(),
    );
    expect(response.body).toMatchObject({
      id: created.id,
      url: "https://example.com/updated",
      is_active: false,
      event_types: ["order.shipped", "order.created"],
    });
    expect(response.body).not.toHaveProperty("signing_secret");

    const after = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(after.url).toBe("https://example.com/updated");
    expect(after.isActive).toBe(false);
    expect(after.eventTypes).toEqual(["order.shipped", "order.created"]);
    expect(after.signingSecretCiphertext).toBe(before.signingSecretCiphertext);
    expect(after.secretKeyVersion).toBe(before.secretKeyVersion);
  });

  it("applies a partial update and leaves omitted fields unchanged", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const response = await userRequest(owner, "patch", `/api/v1/endpoints/${created.id}`)
      .send({ is_active: false });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      url: ENDPOINT_URL,
      is_active: false,
      event_types: ["order.created"],
    });
  });

  it("accepts an empty body as a no-op", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const response = await userRequest(
      owner,
      "patch",
      `/api/v1/endpoints/${created.id}`,
    ).send({});

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: created.id,
      url: ENDPOINT_URL,
      is_active: true,
      event_types: ["order.created"],
    });
  });

  it("rejects unknown, ownership, secret, and server-managed fields", async () => {
    const owner = await provision();
    const other = await provision("patch-other@example.com");
    const created = await createEndpoint(owner);

    for (const field of [
      "user_id",
      "id",
      "signing_secret",
      "secret",
      "signing_secret_ciphertext",
      "secret_key_version",
      "deleted_at",
      "created_at",
      "updated_at",
    ]) {
      const value = field === "user_id" ? other.user.id : "client-supplied";
      const response = await userRequest(owner, "patch", `/api/v1/endpoints/${created.id}`)
        .send({ [field]: value });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("validation_error");
    }

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.userId).toBe(owner.user.id);
    expect(stored.deletedAt).toBeNull();
  });

  it.each([
    ["a relative URL", "/webhooks"],
    ["a non-http scheme", "ftp://example.com/webhooks"],
    ["embedded credentials", "https://user:password@example.com/webhooks"],
    ["a fragment", "https://example.com/webhooks#section"],
    ["plain http when disabled", "http://example.com/webhooks"],
    ["an empty value", "   "],
  ])("rejects %s on update", async (_label, url) => {
    const owner = await provision();
    const created = await createEndpoint(owner);

    const response = await userRequest(owner, "patch", `/api/v1/endpoints/${created.id}`)
      .send({ url });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.url).toBe(ENDPOINT_URL);
  });

  it("re-runs SSRF validation when the URL changes", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner);

    const response = await request(
      apiApp(false, {
        lookup: staticLookup([{ address: "127.0.0.1", family: 4 }]),
      }),
    )
      .patch(`/api/v1/endpoints/${created.id}`)
      .set("Authorization", `Bearer ${owner.plaintextApiKey}`)
      .send({ url: ENDPOINT_URL });

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
      details: { category: "loopback" },
    });
    expect(JSON.stringify(response.body)).not.toContain("127.0.0.1");

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.url).toBe(ENDPOINT_URL);
  });

  it("accepts plain http only when ALLOW_INSECURE_HTTP is enabled", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner);

    const response = await request(apiApp(true))
      .patch(`/api/v1/endpoints/${created.id}`)
      .set("Authorization", `Bearer ${owner.plaintextApiKey}`)
      .send({ url: "http://example.com:4000/updated" });

    expect(response.status).toBe(200);
    expect(response.body.url).toBe("http://example.com:4000/updated");
  });

  it("returns 404 for another user's endpoint, an unknown ID, and a soft-deleted endpoint", async () => {
    const owner = await provision("patch-owner@example.com");
    const other = await provision("patch-other-404@example.com");
    const created = await createEndpoint(owner);

    const crossUser = await userRequest(other, "patch", `/api/v1/endpoints/${created.id}`)
      .send({ is_active: false });

    await prisma.endpoint.update({
      where: { id: created.id as string },
      data: { deletedAt: new Date(), isActive: false },
    });
    const deleted = await userRequest(owner, "patch", `/api/v1/endpoints/${created.id}`)
      .send({ is_active: true });
    const unknown = await userRequest(owner, "patch", "/api/v1/endpoints/00000000-0000-4000-8000-000000000000")
      .send({ is_active: false });

    for (const response of [crossUser, deleted, unknown]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("not_found");
    }

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.isActive).toBe(false);
  });

  it("rejects a malformed ID with validation_error", async () => {
    const owner = await provision();

    const response = await userRequest(owner, "patch", "/api/v1/endpoints/not-a-uuid")
      .send({ is_active: false });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
  });

  it("requires a user key", async () => {
    const response = await request(apiApp())
      .patch("/api/v1/endpoints/00000000-0000-4000-8000-000000000000")
      .send({ is_active: false });

    expect(response.status).toBe(401);
  });
});

describe("POST /api/v1/endpoints/:id/rotate-secret", () => {
  it("replaces the stored ciphertext and returns the new secret exactly once", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner);
    const before = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });

    const response = await userRequest(owner, "post",
      `/api/v1/endpoints/${created.id}/rotate-secret`,
    );

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(
      [...ENDPOINT_RESPONSE_KEYS, "signing_secret"].sort(),
    );
    expect(response.body.id).toBe(created.id);
    expect(response.body.signing_secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(response.body.signing_secret).not.toBe(created.signing_secret);

    const after = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(after.signingSecretCiphertext).not.toBe(
      before.signingSecretCiphertext,
    );
    expect(after.secretKeyVersion).toBe(before.secretKeyVersion);
    expect(
      decryptSigningSecret(after.signingSecretCiphertext, secretEncryptionKey),
    ).toBe(response.body.signing_secret);

    const detail = await userRequest(owner, "get",
      `/api/v1/endpoints/${created.id}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body).not.toHaveProperty("signing_secret");
    expect(JSON.stringify(detail.body)).not.toContain(
      response.body.signing_secret as string,
    );
  });

  it("generates a different secret on every rotation", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner);

    const first = await userRequest(owner, "post",
      `/api/v1/endpoints/${created.id}/rotate-secret`,
    );
    const second = await userRequest(owner, "post",
      `/api/v1/endpoints/${created.id}/rotate-secret`,
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.signing_secret).not.toBe(second.body.signing_secret);
  });

  it("returns 404 for another user's endpoint, an unknown ID, and a soft-deleted endpoint", async () => {
    const owner = await provision("rotate-owner@example.com");
    const other = await provision("rotate-other@example.com");
    const created = await createEndpoint(owner);
    const before = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });

    const crossUser = await userRequest(other, "post",
      `/api/v1/endpoints/${created.id}/rotate-secret`,
    );

    await prisma.endpoint.update({
      where: { id: created.id as string },
      data: { deletedAt: new Date(), isActive: false },
    });
    const deleted = await userRequest(owner, "post",
      `/api/v1/endpoints/${created.id}/rotate-secret`,
    );
    const unknown = await userRequest(owner, "post",
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000/rotate-secret",
    );

    for (const response of [crossUser, deleted, unknown]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("not_found");
    }

    const after = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(after.signingSecretCiphertext).toBe(before.signingSecretCiphertext);
  });

  it("rejects a malformed ID with validation_error", async () => {
    const owner = await provision();

    const response = await userRequest(owner, "post",
      "/api/v1/endpoints/not-a-uuid/rotate-secret",
    );

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
  });

  it("requires a user key", async () => {
    const response = await request(apiApp()).post(
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000/rotate-secret",
    );

    expect(response.status).toBe(401);
  });
});

describe("DELETE /api/v1/endpoints/:id", () => {
  it("soft-deletes the endpoint, hides it, and retains delivery history", async () => {
    const owner = await provision();
    const created = await createEndpoint(owner, {
      url: ENDPOINT_URL,
      event_types: ["order.created"],
    });

    const event = await prisma.event.create({
      data: {
        userId: owner.user.id,
        type: "order.created",
        payload: { id: "evt_1" },
        rawPayload: '{"id":"evt_1"}',
      },
      select: { id: true },
    });
    const delivery = await prisma.delivery.create({
      data: {
        eventId: event.id,
        endpointId: created.id as string,
      },
      select: { id: true },
    });

    const response = await userRequest(owner, "delete",
      `/api/v1/endpoints/${created.id}`,
    );

    expect(response.status).toBe(204);

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.deletedAt).not.toBeNull();
    expect(stored.isActive).toBe(false);
    expect(stored.userId).toBe(owner.user.id);
    expect(
      await prisma.delivery.count({ where: { id: delivery.id } }),
    ).toBe(1);

    const detail = await userRequest(owner, "get",
      `/api/v1/endpoints/${created.id}`,
    );
    const list = await userRequest(owner, "get", "/api/v1/endpoints");
    expect(detail.status).toBe(404);
    expect(list.body.pagination.total).toBe(0);
    expect(list.body.data).toEqual([]);
  });

  it("returns 404 for a repeated delete, another user's endpoint, an unknown ID, and a malformed ID", async () => {
    const owner = await provision("delete-owner@example.com");
    const other = await provision("delete-other@example.com");
    const created = await createEndpoint(owner);

    const first = await userRequest(owner, "delete",
      `/api/v1/endpoints/${created.id}`,
    );
    const repeated = await userRequest(owner, "delete",
      `/api/v1/endpoints/${created.id}`,
    );
    const crossUser = await userRequest(other, "delete",
      `/api/v1/endpoints/${created.id}`,
    );
    const unknown = await userRequest(owner, "delete",
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000",
    );
    const malformed = await userRequest(owner, "delete",
      "/api/v1/endpoints/not-a-uuid",
    );

    expect(first.status).toBe(204);
    for (const response of [repeated, crossUser, unknown]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("not_found");
    }
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("validation_error");
  });

  it("does not delete another user's endpoint", async () => {
    const owner = await provision("delete-owner-2@example.com");
    const other = await provision("delete-other-2@example.com");
    const created = await createEndpoint(owner);

    const response = await userRequest(other, "delete",
      `/api/v1/endpoints/${created.id}`,
    );

    expect(response.status).toBe(404);

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.id as string },
    });
    expect(stored.deletedAt).toBeNull();
    expect(stored.isActive).toBe(true);
  });

  it("requires a user key", async () => {
    const response = await request(apiApp()).delete(
      "/api/v1/endpoints/00000000-0000-4000-8000-000000000000",
    );

    expect(response.status).toBe(401);
  });
});
