import { randomBytes } from "node:crypto";

import { Router } from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import { createApp } from "../../src/http/app";
import { createUserAuthMiddleware } from "../../src/http/auth";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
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

function apiApp(): ReturnType<typeof createApp> {
  return createApp({
    api: {
      prisma,
      bootstrapApiKey,
      secretEncryptionKey: randomBytes(32),
      allowInsecureHttp: false,
      deliveryQueue,
    },
  });
}

async function provision(): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email: "auth@example.com" });
}

describe("user API key authentication", () => {
  it("attaches the user and key derived from a valid key", async () => {
    const provisioned = await provision();
    const routes = Router();

    routes.get(
      "/whoami",
      createUserAuthMiddleware({ prisma, bootstrapApiKey }),
      (request_, response) => {
        response.json(request_.auth);
      },
    );

    const response = await request(createApp({ routes }))
      .get("/whoami")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      userId: provisioned.user.id,
      apiKeyId: provisioned.apiKey.id,
    });
  });

  it("lets a valid key through to user data route groups", async () => {
    const provisioned = await provision();

    const events = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
    const deliveries = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);
    const endpoints = await request(apiApp())
      .get("/api/v1/endpoints")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

    // The M4.1–M4.3 list handlers prove the request passed authentication.
    expect(events.status).toBe(200);
    expect(deliveries.status).toBe(200);
    expect(endpoints.status).toBe(200);
  });

  it("rejects a missing key with 401", async () => {
    const response = await request(apiApp()).get("/api/v1/endpoints");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: "unauthorized",
        message: "Missing or invalid credentials",
      },
    });
  });

  it("rejects an unknown key with 401", async () => {
    const response = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer whk_${"a".repeat(43)}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("rejects malformed authorization schemes with 401", async () => {
    const provisioned = await provision();

    const responses = await Promise.all([
      request(apiApp())
        .get("/api/v1/events")
        .set("Authorization", provisioned.plaintextApiKey),
      request(apiApp())
        .get("/api/v1/events")
        .set("Authorization", `Basic ${provisioned.plaintextApiKey}`),
      request(apiApp())
        .get("/api/v1/events")
        .set("Authorization", "Bearer"),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("unauthorized");
    }
  });

  it("rejects a deleted key with 401 immediately (D24)", async () => {
    const provisioned = await provision();

    await prisma.apiKey.delete({ where: { id: provisioned.apiKey.id } });

    const response = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("returns 403 when the bootstrap key is used on a user data route", async () => {
    const response = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${bootstrapApiKey}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("forbidden");
  });
});

describe("bootstrap key authentication", () => {
  it("lets the configured bootstrap key through to the admin route group", async () => {
    const response = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey);

    // The M4.4 list handler proves the request passed bootstrap auth.
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });

  it("rejects a missing bootstrap key with 401", async () => {
    const response = await request(apiApp()).get("/api/v1/api-keys");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("rejects an invalid bootstrap key with 401", async () => {
    const response = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", "c".repeat(43));

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
  });

  it("returns 403 when a user key is used on the admin route", async () => {
    const provisioned = await provision();

    const responses = await Promise.all([
      request(apiApp())
        .get("/api/v1/api-keys")
        .set("X-Bootstrap-Key", provisioned.plaintextApiKey),
      request(apiApp())
        .get("/api/v1/api-keys")
        .set("Authorization", `Bearer ${provisioned.plaintextApiKey}`),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("forbidden");
    }
  });
});
