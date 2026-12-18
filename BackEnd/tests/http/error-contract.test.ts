import { randomBytes, randomUUID } from "node:crypto";

import { Router } from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPrismaClient } from "../../src/db/client";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../../src/endpoints/signing-secret";
import { createApp, MAX_REQUEST_BODY_BYTES } from "../../src/http/app";
import {
  AppError,
  ERROR_STATUS_BY_CODE,
  type ErrorCode,
} from "../../src/http/errors";
import { generateApiKey } from "../../src/auth/api-key";
import {
  provisionUserWithApiKey,
  type ProvisionedUser,
} from "../../src/provisioning/provision-user";
import { createLogCapture } from "../support/log-capture";
import { PUBLIC_LOOKUP } from "../support/ssrf";

/**
 * M5.2 — cross-cutting D18 error contract suite.
 *
 * Every error response, including unhandled production failures and errors
 * raised before route validation (body parsing, malformed URLs, unsupported
 * media types), must use the canonical `{ error: { code, message, details? } }`
 * shape with the documented status and no stack traces or internal details.
 */

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const deliveryQueue = { enqueueDelivery: async () => undefined };
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

async function provision(
  email = "error-contract@example.com",
): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

interface ResponseLike {
  status: number;
  headers: Record<string, unknown>;
  body: any;
}

function expectErrorContract(
  response: ResponseLike,
  status: number,
  code: ErrorCode,
): void {
  expect(response.status).toBe(status);
  expect(ERROR_STATUS_BY_CODE[code]).toBe(status);
  expect(String(response.headers["content-type"] ?? "")).toContain(
    "application/json",
  );
  expect(response.headers["x-request-id"]).toMatch(UUID_PATTERN);

  expect(Object.keys(response.body)).toEqual(["error"]);
  expect(response.body.error).toMatchObject({
    code,
    message: expect.any(String),
  });
  expect(Object.keys(response.body.error).every((key) =>
    ["code", "message", "details"].includes(key),
  )).toBe(true);
  expect(response.body.error.message.length).toBeGreaterThan(0);

  if ("details" in response.body.error) {
    expect(response.body.error.details).not.toBeNull();
    expect(typeof response.body.error.details).toBe("object");
    expect(Array.isArray(response.body.error.details)).toBe(false);
  }

  const serialized = JSON.stringify(response.body);
  expect(serialized).not.toContain("stack");
  expect(serialized).not.toMatch(/\bat\s+\S+\s+\(/);
  expect(response.body.error).not.toHaveProperty("stack");
}

describe("canonical error catalog", () => {
  it("pins every D18 canonical code to its documented status", () => {
    expect(ERROR_STATUS_BY_CODE).toEqual({
      validation_error: 400,
      unauthorized: 401,
      forbidden: 403,
      not_found: 404,
      conflict: 409,
      payload_too_large: 413,
      unsupported_media_type: 415,
      ssrf_blocked: 400,
      internal_error: 500,
    });
  });

  it("rejects an AppError whose status does not match its canonical code", () => {
    expect(
      () => new AppError(404, "validation_error", "wrong status"),
    ).toThrow(/Invalid error mapping for validation_error/);
  });

  it("returns every canonical status/code with the D18 shape", async () => {
    const user = await provision("canonical@example.com");

    const unauthorized = await request(apiApp()).get("/api/v1/events");
    expectErrorContract(unauthorized, 401, "unauthorized");

    const forbidden = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${bootstrapApiKey}`);
    expectErrorContract(forbidden, 403, "forbidden");

    const notFound = await request(apiApp()).get("/api/v1/does-not-exist");
    expectErrorContract(notFound, 404, "not_found");

    const validation = await request(apiApp())
      .post("/api/v1/endpoints")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ url: "not-a-url" }));
    expectErrorContract(validation, 400, "validation_error");
    expect(validation.body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "url" })]),
    );

    const ssrf = await request(apiApp())
      .post("/api/v1/endpoints")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ url: "https://127.0.0.1/hook" }));
    expectErrorContract(ssrf, 400, "ssrf_blocked");
    expect(ssrf.body.error.message).toBe("Endpoint URL is not allowed");
    expect(ssrf.body.error.details).toEqual({ category: "loopback" });
    expect(JSON.stringify(ssrf.body)).not.toContain("127.0.0.1");

    const endpoint = await prisma.endpoint.create({
      data: {
        userId: user.user.id,
        url: "https://example.com/webhooks",
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
        secretKeyVersion: 1,
      },
      select: { id: true },
    });
    const event = await prisma.event.create({
      data: {
        userId: user.user.id,
        type: "order.created",
        payload: {},
        rawPayload: "{}",
      },
      select: { id: true },
    });
    const delivery = await prisma.delivery.create({
      data: {
        eventId: event.id,
        endpointId: endpoint.id,
        status: "success",
      },
      select: { id: true },
    });

    const conflict = await request(apiApp())
      .post(`/api/v1/deliveries/${delivery.id}/retry`)
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expectErrorContract(conflict, 409, "conflict");

    const tooLarge = await request(apiApp())
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send(
        JSON.stringify({
          type: "order.created",
          payload: { data: "x".repeat(MAX_REQUEST_BODY_BYTES) },
        }),
      );
    expectErrorContract(tooLarge, 413, "payload_too_large");

    const unsupportedMedia = await request(apiApp())
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "text/plain")
      .send("not json");
    expectErrorContract(unsupportedMedia, 415, "unsupported_media_type");

    const routes = Router();
    routes.get("/internal-failure", () => {
      throw new Error("internal-failure-sentinel");
    });
    const internal = await request(createApp({ routes })).get(
      "/internal-failure",
    );
    expectErrorContract(internal, 500, "internal_error");
    expect(internal.body).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    });
  });
});

describe("JSON media-type enforcement (D29)", () => {
  it("returns 415 on every JSON-body route for non-JSON or missing Content-Type", async () => {
    const user = await provision("media-type@example.com");
    const endpoint = await prisma.endpoint.create({
      data: {
        userId: user.user.id,
        url: "https://example.com/webhooks",
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
        secretKeyVersion: 1,
      },
      select: { id: true },
    });

    const userRoutes = [
      { method: "post" as const, path: "/api/v1/events", body: "{}" },
      { method: "post" as const, path: "/api/v1/endpoints", body: "{}" },
      {
        method: "patch" as const,
        path: `/api/v1/endpoints/${endpoint.id}`,
        body: "{}",
      },
    ];

    for (const route of userRoutes) {
      for (const contentType of [
        "text/plain",
        "application/x-www-form-urlencoded",
        null,
      ]) {
        const configured = request(apiApp())
          [route.method](route.path)
          .set("Authorization", `Bearer ${user.plaintextApiKey}`);
        if (contentType !== null) {
          configured.set("Content-Type", contentType).send(route.body);
        }
        const response = await configured;
        expectErrorContract(response, 415, "unsupported_media_type");
      }
    }

    for (const contentType of ["text/plain", null]) {
      const configured = request(apiApp())
        .post("/api/v1/api-keys")
        .set("X-Bootstrap-Key", bootstrapApiKey);
      if (contentType !== null) {
        configured.set("Content-Type", contentType).send("{}");
      }
      const response = await configured;
      expectErrorContract(response, 415, "unsupported_media_type");
    }

    expect(await prisma.event.count()).toBe(0);
    expect(await prisma.endpoint.count()).toBe(1);
    expect(await prisma.apiKey.count()).toBe(1);
  });

  it("keeps authentication ahead of media-type validation", async () => {
    const response = await request(apiApp())
      .post("/api/v1/events")
      .set("Content-Type", "text/plain")
      .send("{}");

    expectErrorContract(response, 401, "unauthorized");
  });

  it("maps unsupported charset and malformed JSON to canonical errors", async () => {
    const routes = Router();
    routes.post("/echo", (requestObject, response) => {
      response.json(requestObject.body);
    });
    const app = createApp({ routes });

    const badCharset = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json; charset=iso-8859-1")
      .send("{}");
    expectErrorContract(badCharset, 415, "unsupported_media_type");

    const malformed = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send('{"broken":');
    expectErrorContract(malformed, 400, "validation_error");
  });
});

describe("unhandled errors and production safety", () => {
  it("never exposes internal messages or stack traces in any environment", async () => {
    const marker = `internal-detail-${randomUUID()}`;
    const capture = createLogCapture();
    const routes = Router();

    routes.get("/explode", () => {
      throw new Error(marker);
    });
    routes.get("/explode-string", () => {
      throw marker;
    });

    const app = createApp({ routes, logger: capture.logger });
    const previousNodeEnv = process.env["NODE_ENV"];

    try {
      for (const environment of ["production", "development", "test"]) {
        process.env["NODE_ENV"] = environment;

        const errorResponse = await request(app).get("/explode");
        expectErrorContract(errorResponse, 500, "internal_error");
        expect(errorResponse.body).toEqual({
          error: { code: "internal_error", message: "Internal server error" },
        });
        expect(JSON.stringify(errorResponse.body)).not.toContain(marker);
        expect(JSON.stringify(errorResponse.body)).not.toContain("Error");

        const stringResponse = await request(app).get("/explode-string");
        expectErrorContract(stringResponse, 500, "internal_error");
        expect(JSON.stringify(stringResponse.body)).not.toContain(marker);
      }
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env["NODE_ENV"];
      } else {
        process.env["NODE_ENV"] = previousNodeEnv;
      }
    }

    const records = capture.records();
    const internalLogs = records.filter(
      (record) => record.msg === "Unhandled request error",
    );
    expect(internalLogs).toHaveLength(3);
    expect(capture.text()).toContain(marker);
  });

  it("redacts credential-shaped strings while logging internal errors", async () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const signingSecret = generateSigningSecret();
    const routes = Router();

    routes.get("/secret-failure", () => {
      throw new Error(`failure with ${signingSecret} and ${key}`);
    });

    const response = await request(
      createApp({ routes, logger: capture.logger }),
    ).get("/secret-failure");

    expectErrorContract(response, 500, "internal_error");
    const output = capture.text();
    expect(output).not.toContain(key);
    expect(output).not.toContain(signingSecret);
    expect(output).toContain("[REDACTED]");
  });

  it("uses the fallback D18 handler if the main error handler itself throws", async () => {
    const capture = createLogCapture();
    const routes = Router();
    const hostileError = new Proxy(
      {},
      {
        get() {
          throw new Error("getter exploded");
        },
      },
    );

    routes.get("/hostile", () => {
      throw hostileError;
    });

    const response = await request(
      createApp({ routes, logger: capture.logger }),
    ).get("/hostile");

    expectErrorContract(response, 500, "internal_error");
    expect(response.body).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    });

    const records = capture.records();
    expect(
      records.some((record) => record.msg === "Unhandled request error"),
    ).toBe(true);
    expect(capture.text()).toContain("getter exploded");
  });
});

describe("request-shape failures", () => {
  it("maps malformed percent-encoding in path parameters to 400 validation_error", async () => {
    const routes = Router();
    routes.get("/decode/:id", (requestObject, response) => {
      response.json({ id: requestObject.params.id });
    });

    const response = await request(createApp({ routes })).get(
      "/decode/%E0%A4%A",
    );

    expectErrorContract(response, 400, "validation_error");
    expect(response.body).toEqual({
      error: { code: "validation_error", message: "Request path is not valid" },
    });
  });

  it("returns 404 not_found for unknown routes and methods", async () => {
    const app = createApp();

    const unknownPath = await request(app).get("/no-such-route");
    expectErrorContract(unknownPath, 404, "not_found");

    const unknownMethod = await request(app).put("/api/v1/events");
    expectErrorContract(unknownMethod, 404, "not_found");
  });
});
