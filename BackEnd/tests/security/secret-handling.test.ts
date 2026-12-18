import { randomBytes, randomUUID } from "node:crypto";

import { Router } from "express";
import type { Logger } from "pino";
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
import { createLogCapture } from "../support/log-capture";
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

function apiApp(logger?: Logger): ReturnType<typeof createApp> {
  return createApp({
    ...(logger === undefined ? {} : { logger }),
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
  logger?: Logger,
) {
  return request(apiApp(logger))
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

    const adminKey = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));
    expect(adminKey.status).toBe(201);
    const adminPlaintextApiKey = adminKey.body.api_key as string;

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

    // The ciphertext and the API key hashes are present; no plaintext is.
    expect(dump).toContain(stored.signingSecretCiphertext);
    expect(dump).toContain(hashApiKey(provisioned.plaintextApiKey));
    expect(dump).toContain(hashApiKey(adminPlaintextApiKey));
    expect(dump).not.toContain(signingSecret);
    expect(dump).not.toContain(provisioned.plaintextApiKey);
    expect(dump).not.toContain(adminPlaintextApiKey);
  });

  it("does not expose API keys on the admin read surface", async () => {
    const provisioned = await provision();
    const created = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));
    expect(created.status).toBe(201);
    const plaintextApiKey = created.body.api_key as string;
    const keyHash = hashApiKey(plaintextApiKey);

    const listed = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey);

    expect(listed.status).toBe(200);
    const serialized = JSON.stringify(listed.body);
    expect(serialized).not.toContain(plaintextApiKey);
    expect(serialized).not.toContain(keyHash);
    expect(serialized).not.toContain(provisioned.plaintextApiKey);
    expect(serialized).not.toContain(hashApiKey(provisioned.plaintextApiKey));
    expect(listed.body.data[0]).not.toHaveProperty("api_key");
    expect(listed.body.data[0]).not.toHaveProperty("key_hash");

    const deleted = await request(apiApp())
      .delete(`/api/v1/api-keys/${created.body.id}`)
      .set("X-Bootstrap-Key", bootstrapApiKey);
    expect(deleted.status).toBe(204);
    expect(JSON.stringify(deleted.body)).not.toContain(plaintextApiKey);
    expect(JSON.stringify(deleted.body)).not.toContain(keyHash);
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

  it("does not expose a secret on the endpoint read and update surface", async () => {
    // M4.3 completes GET, list, and PATCH. None of them may serialize the
    // stored row or return the plaintext secret generated at create time.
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
      expect(response.status).toBe(200);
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

  it("returns an API key's plaintext only on create and never lists its hash", async () => {
    const provisioned = await provision();
    const created = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ user_id: provisioned.user.id }));

    expect(created.status).toBe(201);
    const plaintextKey = created.body.api_key as string;
    const keyHash = hashApiKey(plaintextKey);
    expect(Object.keys(created.body)).toEqual([
      "id",
      "user_id",
      "prefix",
      "last_four",
      "created_at",
      "api_key",
    ]);
    expect(JSON.stringify(created.body)).not.toContain(keyHash);

    const listed = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey);

    expect(listed.status).toBe(200);
    for (const item of listed.body.data) {
      expect(item).not.toHaveProperty("api_key");
      expect(item).not.toHaveProperty("key_hash");
    }
    expect(JSON.stringify(listed.body)).not.toContain(plaintextKey);
    expect(JSON.stringify(listed.body)).not.toContain(keyHash);

    const dump = await dumpDatabase();
    expect(dump).toContain(keyHash);
    expect(dump).not.toContain(plaintextKey);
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
    const capture = createLogCapture();
    const provisioned = await provision();
    const created = await createEndpoint(provisioned, {}, capture.logger);

    expect(created.status).toBe(201);

    const records = capture.records();
    expect(records.length).toBeGreaterThan(0);
    expect(records.some((record) => record.msg === "request completed")).toBe(
      true,
    );
    expect(capture.text()).not.toContain(created.body.signing_secret as string);
  });

  it("redacts secrets from runtime failure logs", async () => {
    const secret = generateSigningSecret();
    const capture = createLogCapture();

    const failingPrisma = {
      $queryRaw: async () => {
        throw new Error(`database failed for ${secret}`);
      },
    };

    const sweeper = startDeliverySweeper({
      prisma: failingPrisma as unknown as PrismaClient,
      queue: {} as never,
      intervalMs: 5,
      logger: capture.logger,
    });

    try {
      await vi.waitFor(() => {
        expect(
          capture
            .records()
            .some((record) => record.msg === "Delivery sweep failed"),
        ).toBe(true);
      });
    } finally {
      await sweeper.close();
    }

    const failure = capture
      .records()
      .find((record) => record.msg === "Delivery sweep failed");

    expect(failure?.["sweep_id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(failure?.level).toBe(50);

    const output = capture.text();
    expect(output).toContain(REDACTED_VALUE);
    expect(output).not.toContain(secret);
  });
});
