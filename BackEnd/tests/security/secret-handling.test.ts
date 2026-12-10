import { randomBytes, randomUUID } from "node:crypto";

import { Router } from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { hashApiKey } from "../../src/auth/api-key";
import { loadConfig } from "../../src/config/env";
import { createPrismaClient } from "../../src/db/client";
import {
  ENDPOINT_RESPONSE_FIELDS,
  toEndpointResponse,
  toEndpointWithSecretResponse,
} from "../../src/endpoints/representation";
import {
  decryptSigningSecret,
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { createApp } from "../../src/http/app";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";
import { REDACTED_VALUE } from "../../src/security/redaction";
import { startDeliverySweeper } from "../../src/worker/delivery-sweeper";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";
import { PUBLIC_LOOKUP } from "../support/ssrf";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const ENDPOINT_URL = "https://example.com/webhooks";
const deliveryQueue = { enqueueDelivery: async () => undefined };

/**
 * Every table that holds application data. The audit dumps all of them, not
 * just endpoints, so a secret copied into the wrong table is caught too.
 */
const APPLICATION_TABLES = [
  "users",
  "api_keys",
  "endpoints",
  "events",
  "deliveries",
  "delivery_attempts",
] as const;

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
      ssrf: { lookup: PUBLIC_LOOKUP },
    },
  });
}

async function provision(email = "audit@example.com"): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

function createEndpoint(
  provisioned: ProvisionedUser,
  body: Record<string, unknown> = {},
) {
  return request(apiApp())
    .post("/api/v1/endpoints")
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
    .set("Content-Type", "application/json")
    .send(JSON.stringify({ url: ENDPOINT_URL, ...body }));
}

function ingestEvent(provisioned: ProvisionedUser, type = "order.created") {
  return request(apiApp())
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`)
    .set("Content-Type", "application/json")
    .send(JSON.stringify({ type, payload: { order_id: randomUUID() } }));
}

/** Serializes every row of every application table as text. */
async function dumpDatabase(): Promise<string> {
  const rows: string[] = [];

  for (const table of APPLICATION_TABLES) {
    const tableRows = await prisma.$queryRawUnsafe<{ row: string }[]>(
      `SELECT row_to_json(r)::text AS row FROM "${table}" r`,
    );
    rows.push(...tableRows.map((entry) => entry.row));
  }

  return rows.join("\n");
}

describe("secret handling audit", () => {
  it("stores only ciphertext and API key hashes at rest", async () => {
    const provisioned = await provision();
    const created = await createEndpoint(provisioned, {
      event_types: ["order.created"],
    });

    expect(created.status).toBe(201);
    const signingSecret = created.body.signing_secret as string;

    // Populate events and deliveries so the dump covers every table.
    const ingestion = await ingestEvent(provisioned);
    expect(ingestion.status).toBe(202);
    expect(await prisma.delivery.count()).toBe(1);

    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.body.id },
    });
    expect(
      decryptSigningSecret(stored.signingSecretCiphertext, secretEncryptionKey),
    ).toBe(signingSecret);

    const dump = await dumpDatabase();

    // The ciphertext and the API key hash are present; neither plaintext is.
    expect(dump).toContain(stored.signingSecretCiphertext);
    expect(dump).toContain(hashApiKey(provisioned.plaintextApiKey));
    expect(dump).not.toContain(signingSecret);
    expect(dump).not.toContain(provisioned.plaintextApiKey);
  });

  it("returns the signing secret only in the create response", async () => {
    const provisioned = await provision();
    const created = await createEndpoint(provisioned, {
      event_types: ["order.created"],
    });

    expect(created.status).toBe(201);
    expect(Object.keys(created.body)).toEqual([
      ...ENDPOINT_RESPONSE_FIELDS,
      "signing_secret",
    ]);

    const signingSecret = created.body.signing_secret as string;
    const stored = await prisma.endpoint.findUniqueOrThrow({
      where: { id: created.body.id },
    });

    const representation = toEndpointResponse(stored);
    expect(Object.keys(representation)).toEqual([...ENDPOINT_RESPONSE_FIELDS]);
    expect(JSON.stringify(representation)).not.toContain(signingSecret);
    expect(JSON.stringify(representation)).not.toContain(
      stored.signingSecretCiphertext,
    );

    // A second endpoint must never reveal the first endpoint's secret.
    const second = await createEndpoint(provisioned, {
      url: "https://example.com/second",
    });
    expect(JSON.stringify(second.body)).not.toContain(signingSecret);
  });

  it("builds GET, list, and PATCH representations without secret columns", () => {
    const signingSecret = generateSigningSecret();
    const row = {
      id: randomUUID(),
      url: ENDPOINT_URL,
      isActive: true,
      eventTypes: ["order.created"],
      createdAt: new Date("2026-12-10T00:00:00.000Z"),
      updatedAt: new Date("2026-12-10T00:01:00.000Z"),
      // Extra columns a full Prisma row carries.
      userId: randomUUID(),
      signingSecretCiphertext: encryptSigningSecret(
        signingSecret,
        secretEncryptionKey,
      ),
      secretKeyVersion: 3,
      deletedAt: new Date("2026-12-10T00:02:00.000Z"),
    };

    const body = toEndpointResponse(row);

    expect(body).toEqual({
      id: row.id,
      url: ENDPOINT_URL,
      is_active: true,
      event_types: ["order.created"],
      created_at: "2026-12-10T00:00:00.000Z",
      updated_at: "2026-12-10T00:01:00.000Z",
    });
    expect(Object.keys(body)).toEqual([...ENDPOINT_RESPONSE_FIELDS]);
    expect(JSON.stringify(body)).not.toContain(signingSecret);
    expect(JSON.stringify(body)).not.toContain(row.signingSecretCiphertext);
    expect(JSON.stringify(body)).not.toContain(row.userId);
    expect(body).not.toHaveProperty("signing_secret");
    expect(body).not.toHaveProperty("secret_key_version");
    expect(body).not.toHaveProperty("deleted_at");

    const withSecret = toEndpointWithSecretResponse(row, signingSecret);
    expect(Object.keys(withSecret)).toEqual([
      ...ENDPOINT_RESPONSE_FIELDS,
      "signing_secret",
    ]);
    expect(withSecret.signing_secret).toBe(signingSecret);
  });

  it("does not expose a secret on the current endpoint read/update surface", async () => {
    // GET, list, and PATCH arrive in M4.3. Until then they must not fall
    // through to a handler that could serialize the stored row; M4.3 changes
    // the status assertion to 200 while keeping the no-secret assertion.
    const provisioned = await provision();
    const created = await createEndpoint(provisioned);
    const signingSecret = created.body.signing_secret as string;
    const authorization = `Bearer ${provisioned.plaintextApiKey}`;

    const responses = await Promise.all([
      request(apiApp())
        .get("/api/v1/endpoints")
        .set("Authorization", authorization),
      request(apiApp())
        .get(`/api/v1/endpoints/${created.body.id}`)
        .set("Authorization", authorization),
      request(apiApp())
        .patch(`/api/v1/endpoints/${created.body.id}`)
        .set("Authorization", authorization)
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ is_active: false })),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(JSON.stringify(response.body)).not.toContain(signingSecret);
    }
  });

  it("does not expose the signing secret through delivery reads", async () => {
    const provisioned = await provision();
    const created = await createEndpoint(provisioned, {
      event_types: ["order.created"],
    });
    const signingSecret = created.body.signing_secret as string;
    const ingestion = await ingestEvent(provisioned);
    const delivery = await prisma.delivery.findFirstOrThrow({
      where: { eventId: ingestion.body.event_id },
    });
    const authorization = `Bearer ${provisioned.plaintextApiKey}`;

    for (const path of [
      `/api/v1/deliveries/${delivery.id}`,
      `/api/v1/deliveries/${delivery.id}/attempts`,
    ]) {
      const response = await request(apiApp())
        .get(path)
        .set("Authorization", authorization);

      expect(response.status).toBe(200);
      expect(JSON.stringify(response.body)).not.toContain(signingSecret);
    }
  });

  it("does not echo submitted secrets or internal error text in responses", async () => {
    const provisioned = await provision();
    const submitted = "client-supplied-secret-value";

    const validation = await createEndpoint(provisioned, {
      signing_secret: submitted,
    });

    expect(validation.status).toBe(400);
    expect(validation.body.error.code).toBe("validation_error");
    expect(JSON.stringify(validation.body)).not.toContain(submitted);

    const internalSecret = generateSigningSecret();
    const routes = Router();
    routes.get("/boom", () => {
      throw new Error(`internal failure for ${internalSecret}`);
    });
    const internal = await request(createApp({ routes })).get("/boom");

    expect(internal.status).toBe(500);
    expect(internal.body).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    });
    expect(JSON.stringify(internal.body)).not.toContain(internalSecret);
  });

  it("does not echo secret configuration values in startup errors", () => {
    const invalidEncryptionKey = `invalid-key-${randomUUID()}`;
    const shortBootstrapKey = "short-bootstrap-key";

    let caught: unknown;

    try {
      loadConfig({
        DATABASE_URL: testDatabaseUrl,
        REDIS_URL: testRedisUrl,
        SECRET_ENCRYPTION_KEY: invalidEncryptionKey,
        BOOTSTRAP_API_KEY: shortBootstrapKey,
        PORT: "0",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);

    const message = (caught as Error).message;
    expect(message).toMatch(/Invalid environment configuration/);
    expect(message).not.toContain(invalidEncryptionKey);
    expect(message).not.toContain(shortBootstrapKey);
  });

  it("does not log the signing secret during endpoint creation", async () => {
    const calls: unknown[][] = [];
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        calls.push(args);
      }),
    );

    try {
      const provisioned = await provision();
      const created = await createEndpoint(provisioned);

      expect(created.status).toBe(201);
      expect(calls.flat().join(" ")).not.toContain(
        created.body.signing_secret as string,
      );
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
  });

  it("redacts secrets from runtime failure logs", async () => {
    const secret = generateSigningSecret();
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });

    const failingPrisma = {
      $queryRaw: async () => {
        throw new Error(`database failed for ${secret}`);
      },
    };

    const sweeper = startDeliverySweeper({
      prisma: failingPrisma as unknown as PrismaClient,
      queue: {} as never,
      intervalMs: 5,
    });

    try {
      await vi.waitFor(() => {
        expect(errors.length).toBeGreaterThan(0);
      });
    } finally {
      await sweeper.close();
      spy.mockRestore();
    }

    const output = errors.join("\n");
    expect(output).toContain(REDACTED_VALUE);
    expect(output).not.toContain(secret);
  });
});
