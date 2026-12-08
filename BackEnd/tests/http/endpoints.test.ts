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
