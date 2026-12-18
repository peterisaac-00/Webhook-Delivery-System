import { randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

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
import { PUBLIC_LOOKUP } from "../support/ssrf";

/**
 * M4.6 — cross-cutting API contract suite.
 *
 * Per-resource tests already cover each handler's detailed behavior. This
 * suite sweep-tests the guarantees that must hold on every documented route:
 * authentication boundaries (401 vs 403), ownership scoping (404), request
 * validation (400 envelope), and D17 pagination.
 */

const prisma = createPrismaClient();
const bootstrapApiKey = "b".repeat(43);
const secretEncryptionKey = randomBytes(32);
const deliveryQueue = { enqueueDelivery: async () => undefined };
const MISSING_ID = randomUUID();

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

async function provision(email: string): Promise<ProvisionedUser> {
  return provisionUserWithApiKey(prisma, { email });
}

type HttpMethod = "get" | "post" | "patch" | "delete";

interface RouteCase {
  method: HttpMethod;
  path: string;
}

interface ResponseLike {
  status: number;
  body: any;
}

function send(
  route: RouteCase,
  configure: (httpRequest: request.Test) => request.Test = (value) => value,
): request.Test {
  const app = apiApp();
  const httpRequest =
    route.method === "get"
      ? request(app).get(route.path)
      : route.method === "post"
        ? request(app).post(route.path)
        : route.method === "patch"
          ? request(app).patch(route.path)
          : request(app).delete(route.path);
  return configure(httpRequest);
}

function expectError(
  response: ResponseLike,
  status: number,
  code: string,
): void {
  expect(response.status).toBe(status);
  expect(response.body.error).toMatchObject({ code });
  expect(typeof response.body.error.message).toBe("string");
  expect(response.body.error).not.toHaveProperty("stack");
  expect(JSON.stringify(response.body)).not.toMatch(/\bat\s+\S+\s+\(/);
}

/** All 13 documented user-data routes (D6/D7/D34). */
const USER_ROUTES: RouteCase[] = [
  { method: "post", path: "/api/v1/endpoints" },
  { method: "get", path: "/api/v1/endpoints" },
  { method: "get", path: `/api/v1/endpoints/${MISSING_ID}` },
  { method: "patch", path: `/api/v1/endpoints/${MISSING_ID}` },
  { method: "delete", path: `/api/v1/endpoints/${MISSING_ID}` },
  { method: "post", path: `/api/v1/endpoints/${MISSING_ID}/rotate-secret` },
  { method: "post", path: "/api/v1/events" },
  { method: "get", path: "/api/v1/events" },
  { method: "get", path: `/api/v1/events/${MISSING_ID}` },
  { method: "get", path: "/api/v1/deliveries" },
  { method: "get", path: `/api/v1/deliveries/${MISSING_ID}` },
  { method: "get", path: `/api/v1/deliveries/${MISSING_ID}/attempts` },
  { method: "post", path: `/api/v1/deliveries/${MISSING_ID}/retry` },
];

/** All 3 documented admin routes (D6/D7/D34). */
const ADMIN_ROUTES: RouteCase[] = [
  { method: "post", path: "/api/v1/api-keys" },
  { method: "get", path: "/api/v1/api-keys" },
  { method: "delete", path: `/api/v1/api-keys/${MISSING_ID}` },
];

describe("authentication boundary matrix", () => {
  it("returns 401 unauthorized on every user route without credentials", async () => {
    for (const route of USER_ROUTES) {
      const response = await send(route);
      expectError(response, 401, "unauthorized");
    }
  });

  it("returns 401 unauthorized on every user route with an unknown key", async () => {
    for (const route of USER_ROUTES) {
      const response = await send(route, (httpRequest) =>
        httpRequest.set("Authorization", `Bearer whk_${"a".repeat(43)}`),
      );
      expectError(response, 401, "unauthorized");
    }
  });

  it("returns 403 forbidden on every user route when the bootstrap key is presented as bearer", async () => {
    for (const route of USER_ROUTES) {
      const response = await send(route, (httpRequest) =>
        httpRequest.set("Authorization", `Bearer ${bootstrapApiKey}`),
      );
      expectError(response, 403, "forbidden");
    }
  });

  it("lets a valid user key pass authentication on every user route", async () => {
    const user = await provision("matrix-user@example.com");

    const expectedStatuses: Record<string, number> = {
      // No Content-Type is sent, so JSON-body routes reject the media type
      // before body validation (D29).
      "post /api/v1/endpoints": 415,
      "get /api/v1/endpoints": 200,
      [`get /api/v1/endpoints/${MISSING_ID}`]: 404,
      [`patch /api/v1/endpoints/${MISSING_ID}`]: 415,
      [`delete /api/v1/endpoints/${MISSING_ID}`]: 404,
      [`post /api/v1/endpoints/${MISSING_ID}/rotate-secret`]: 404,
      "post /api/v1/events": 415,
      "get /api/v1/events": 200,
      [`get /api/v1/events/${MISSING_ID}`]: 404,
      "get /api/v1/deliveries": 200,
      [`get /api/v1/deliveries/${MISSING_ID}`]: 404,
      [`get /api/v1/deliveries/${MISSING_ID}/attempts`]: 404,
      [`post /api/v1/deliveries/${MISSING_ID}/retry`]: 404,
    };

    for (const route of USER_ROUTES) {
      const response = await send(route, (httpRequest) =>
        httpRequest.set("Authorization", `Bearer ${user.plaintextApiKey}`),
      );

      expect(response.status).not.toBe(401);
      expect(response.status).not.toBe(403);
      expect(response.status).toBe(
        expectedStatuses[`${route.method} ${route.path}`],
      );
    }
  });

  it("returns 401 unauthorized on every admin route when the bootstrap key is missing or wrong", async () => {
    for (const route of ADMIN_ROUTES) {
      const missing = await send(route);
      expectError(missing, 401, "unauthorized");

      const wrong = await send(route, (httpRequest) =>
        httpRequest.set("X-Bootstrap-Key", "c".repeat(43)),
      );
      expectError(wrong, 401, "unauthorized");
    }
  });

  it("returns 403 forbidden on every admin route when a valid user key is used in either header", async () => {
    const user = await provision("matrix-admin@example.com");

    for (const route of ADMIN_ROUTES) {
      const bootstrapHeader = await send(route, (httpRequest) =>
        httpRequest.set("X-Bootstrap-Key", user.plaintextApiKey),
      );
      expectError(bootstrapHeader, 403, "forbidden");

      const bearerHeader = await send(route, (httpRequest) =>
        httpRequest.set("Authorization", `Bearer ${user.plaintextApiKey}`),
      );
      expectError(bearerHeader, 403, "forbidden");
    }
  });

  it("lets the bootstrap key pass authentication on every admin route", async () => {
    const expectedStatuses: Record<string, number> = {
      "post /api/v1/api-keys": 415,
      "get /api/v1/api-keys": 200,
      [`delete /api/v1/api-keys/${MISSING_ID}`]: 404,
    };

    for (const route of ADMIN_ROUTES) {
      const response = await send(route, (httpRequest) =>
        httpRequest.set("X-Bootstrap-Key", bootstrapApiKey),
      );

      expect(response.status).not.toBe(401);
      expect(response.status).not.toBe(403);
      expect(response.status).toBe(
        expectedStatuses[`${route.method} ${route.path}`],
      );
    }
  });
});

interface OwnedFixtures {
  endpointId: string;
  eventId: string;
  deliveryId: string;
}

async function createOwnedFixtures(
  owner: ProvisionedUser,
  options: { deliveryStatus?: string; endpointOwnerId?: string } = {},
): Promise<OwnedFixtures> {
  const endpoint = await prisma.endpoint.create({
    data: {
      userId: options.endpointOwnerId ?? owner.user.id,
      url: "https://example.com/webhooks",
      eventTypes: ["order.created"],
      signingSecretCiphertext: encryptSigningSecret(
        generateSigningSecret(),
        secretEncryptionKey,
      ),
    },
    select: { id: true },
  });

  const event = await prisma.event.create({
    data: {
      userId: owner.user.id,
      type: "order.created",
      payload: { hello: "world" },
      rawPayload: '{"hello":"world"}',
    },
    select: { id: true },
  });

  const delivery = await prisma.delivery.create({
    data: {
      eventId: event.id,
      endpointId: endpoint.id,
      status: options.deliveryStatus ?? "failed",
    },
    select: { id: true },
  });

  return {
    endpointId: endpoint.id,
    eventId: event.id,
    deliveryId: delivery.id,
  };
}

describe("ownership scoping matrix (404)", () => {
  it("returns the same 404 for every single-resource route owned by another user", async () => {
    const owner = await provision("matrix-owner@example.com");
    const intruder = await provision("matrix-intruder@example.com");
    const fixtures = await createOwnedFixtures(owner);

    const cases: Array<{
      route: RouteCase;
      message: string;
      body?: string;
      contentType?: boolean;
    }> = [
      {
        route: {
          method: "get",
          path: `/api/v1/endpoints/${fixtures.endpointId}`,
        },
        message: "Endpoint not found",
      },
      {
        route: {
          method: "patch",
          path: `/api/v1/endpoints/${fixtures.endpointId}`,
        },
        message: "Endpoint not found",
        body: "{}",
      },
      {
        route: {
          method: "delete",
          path: `/api/v1/endpoints/${fixtures.endpointId}`,
        },
        message: "Endpoint not found",
      },
      {
        route: {
          method: "post",
          path: `/api/v1/endpoints/${fixtures.endpointId}/rotate-secret`,
        },
        message: "Endpoint not found",
      },
      {
        route: {
          method: "get",
          path: `/api/v1/events/${fixtures.eventId}`,
        },
        message: "Event not found",
      },
      {
        route: {
          method: "get",
          path: `/api/v1/deliveries/${fixtures.deliveryId}`,
        },
        message: "Delivery not found",
      },
      {
        route: {
          method: "get",
          path: `/api/v1/deliveries/${fixtures.deliveryId}/attempts`,
        },
        message: "Delivery not found",
      },
      {
        route: {
          method: "post",
          path: `/api/v1/deliveries/${fixtures.deliveryId}/retry`,
        },
        message: "Delivery not found",
      },
    ];

    for (const testCase of cases) {
      const response = await send(testCase.route, (httpRequest) => {
        let configured = httpRequest.set(
          "Authorization",
          `Bearer ${intruder.plaintextApiKey}`,
        );
        if (testCase.body !== undefined) {
          configured = configured
            .set("Content-Type", "application/json")
            .send(testCase.body);
        }
        return configured;
      });

      expectError(response, 404, "not_found");
      expect(response.body.error.message).toBe(testCase.message);
    }
  });

  it("returns the identical 404 for a foreign ID and an unknown ID", async () => {
    const owner = await provision("matrix-owner-2@example.com");
    const intruder = await provision("matrix-intruder-2@example.com");
    const fixtures = await createOwnedFixtures(owner);

    const getForeign = await request(apiApp())
      .get(`/api/v1/endpoints/${fixtures.endpointId}`)
      .set("Authorization", `Bearer ${intruder.plaintextApiKey}`);
    const getUnknown = await request(apiApp())
      .get(`/api/v1/endpoints/${MISSING_ID}`)
      .set("Authorization", `Bearer ${intruder.plaintextApiKey}`);

    expect(getForeign.status).toBe(404);
    expect(getUnknown.status).toBe(404);
    expect(getForeign.body).toEqual(getUnknown.body);
  });

  it("hides another user's resources from every list endpoint", async () => {
    const owner = await provision("matrix-list-owner@example.com");
    const viewer = await provision("matrix-list-viewer@example.com");
    const fixtures = await createOwnedFixtures(owner);

    const endpoints = await request(apiApp())
      .get("/api/v1/endpoints")
      .set("Authorization", `Bearer ${viewer.plaintextApiKey}`);
    const events = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${viewer.plaintextApiKey}`);
    const deliveries = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${viewer.plaintextApiKey}`);

    expect(endpoints.status).toBe(200);
    expect(events.status).toBe(200);
    expect(deliveries.status).toBe(200);
    expect(endpoints.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
    expect(events.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
    expect(deliveries.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });

    const ownerDeliveries = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${owner.plaintextApiKey}`);
    expect(ownerDeliveries.body.pagination.total).toBe(1);
    expect(ownerDeliveries.body.data[0].id).toBe(fixtures.deliveryId);
  });

  it("hides a delivery when the event is owned but the endpoint belongs to another user", async () => {
    const owner = await provision("matrix-mixed-owner@example.com");
    const other = await provision("matrix-mixed-other@example.com");
    const fixtures = await createOwnedFixtures(owner, {
      endpointOwnerId: other.user.id,
    });

    const detail = await request(apiApp())
      .get(`/api/v1/deliveries/${fixtures.deliveryId}`)
      .set("Authorization", `Bearer ${owner.plaintextApiKey}`);
    const list = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${owner.plaintextApiKey}`);

    expectError(detail, 404, "not_found");
    expect(list.body).toEqual({
      data: [],
      pagination: { limit: 20, offset: 0, total: 0 },
    });
  });
});

describe("path ID validation matrix", () => {
  const malformedIdRoutes: Array<{ route: RouteCase; body?: string }> = [
    { route: { method: "get", path: "/api/v1/endpoints/not-a-uuid" } },
    { route: { method: "patch", path: "/api/v1/endpoints/not-a-uuid" }, body: "{}" },
    { route: { method: "delete", path: "/api/v1/endpoints/not-a-uuid" } },
    {
      route: {
        method: "post",
        path: "/api/v1/endpoints/not-a-uuid/rotate-secret",
      },
    },
    { route: { method: "get", path: "/api/v1/events/not-a-uuid" } },
    { route: { method: "get", path: "/api/v1/deliveries/not-a-uuid" } },
    {
      route: { method: "get", path: "/api/v1/deliveries/not-a-uuid/attempts" },
    },
    { route: { method: "post", path: "/api/v1/deliveries/not-a-uuid/retry" } },
  ];

  it("returns 400 validation_error with an id issue on every single-resource user route", async () => {
    const user = await provision("matrix-path@example.com");

    for (const testCase of malformedIdRoutes) {
      const response = await send(testCase.route, (httpRequest) => {
        let configured = httpRequest.set(
          "Authorization",
          `Bearer ${user.plaintextApiKey}`,
        );
        if (testCase.body !== undefined) {
          configured = configured
            .set("Content-Type", "application/json")
            .send(testCase.body);
        }
        return configured;
      });

      expectError(response, 400, "validation_error");
      expect(response.body.error.details.issues).toEqual([
        expect.objectContaining({ path: "id" }),
      ]);
    }
  });

  it("returns 400 validation_error with an id issue when deleting an API key with a malformed ID", async () => {
    const response = await request(apiApp())
      .delete("/api/v1/api-keys/not-a-uuid")
      .set("X-Bootstrap-Key", bootstrapApiKey);

    expectError(response, 400, "validation_error");
    expect(response.body.error.details.issues).toEqual([
      expect.objectContaining({ path: "id" }),
    ]);
  });
});

describe("strict body validation matrix", () => {
  it("rejects unknown and server-managed fields on endpoint and event bodies", async () => {
    const user = await provision("matrix-strict@example.com");
    const fixtures = await createOwnedFixtures(user);

    const cases: Array<{
      route: RouteCase;
      body: Record<string, unknown>;
      rejectedField: string;
    }> = [
      {
        route: { method: "post", path: "/api/v1/endpoints" },
        body: { url: "https://example.com/hook", user_id: user.user.id },
        rejectedField: "user_id",
      },
      {
        route: { method: "post", path: "/api/v1/endpoints" },
        body: { url: "https://example.com/hook", signing_secret: "whsec_fake" },
        rejectedField: "signing_secret",
      },
      {
        route: {
          method: "patch",
          path: `/api/v1/endpoints/${fixtures.endpointId}`,
        },
        body: { user_id: user.user.id },
        rejectedField: "user_id",
      },
      {
        route: { method: "post", path: "/api/v1/events" },
        body: { type: "order.created", payload: {}, user_id: user.user.id },
        rejectedField: "user_id",
      },
    ];

    for (const testCase of cases) {
      const response = await send(testCase.route, (httpRequest) =>
        httpRequest
          .set("Authorization", `Bearer ${user.plaintextApiKey}`)
          .set("Content-Type", "application/json")
          .send(JSON.stringify(testCase.body)),
      );

      expectError(response, 400, "validation_error");
      expect(response.body.error.details.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "unrecognized_keys",
            message: expect.stringContaining(`"${testCase.rejectedField}"`),
          }),
        ]),
      );
    }
  });

  it("rejects client-supplied key metadata on API-key creation", async () => {
    const user = await provision("matrix-key-strict@example.com");

    const response = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey)
      .set("Content-Type", "application/json")
      .send(
        JSON.stringify({
          user_id: user.user.id,
          prefix: "whk_1234",
        }),
      );

    expectError(response, 400, "validation_error");
    expect(response.body.error.details.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unrecognized_keys",
          message: expect.stringContaining('"prefix"'),
        }),
      ]),
    );
  });

  it("rejects non-object JSON bodies with validation_error", async () => {
    const user = await provision("matrix-non-object@example.com");

    const endpointResponse = await request(apiApp())
      .post("/api/v1/endpoints")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send("[]");

    const eventResponse = await request(apiApp())
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`)
      .set("Content-Type", "application/json")
      .send("[]");

    const apiKeyResponse = await request(apiApp())
      .post("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey)
      .set("Content-Type", "application/json")
      .send("[]");

    expectError(endpointResponse, 400, "validation_error");
    expectError(eventResponse, 400, "validation_error");
    expectError(apiKeyResponse, 400, "validation_error");
  });

  it("rejects an unknown delivery status filter with validation_error", async () => {
    const user = await provision("matrix-status@example.com");

    const response = await request(apiApp())
      .get("/api/v1/deliveries?status=archived")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);

    expectError(response, 400, "validation_error");
    expect(response.body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "status" })]),
    );
  });
});

describe("D17 pagination validation matrix", () => {
  const invalidQueries: Array<{ query: string; issuePath: string }> = [
    { query: "limit=0", issuePath: "limit" },
    { query: "limit=101", issuePath: "limit" },
    { query: "limit=1.5", issuePath: "limit" },
    { query: "limit=abc", issuePath: "limit" },
    { query: "offset=-1", issuePath: "offset" },
    { query: "offset=abc", issuePath: "offset" },
  ];

  it("returns 400 validation_error on invalid windows for every list route", async () => {
    const user = await provision("matrix-pagination-invalid@example.com");
    const fixtures = await createOwnedFixtures(user);

    const listPaths = [
      "/api/v1/endpoints",
      "/api/v1/events",
      "/api/v1/deliveries",
      `/api/v1/deliveries/${fixtures.deliveryId}/attempts`,
    ];

    for (const path of listPaths) {
      for (const invalid of invalidQueries) {
        const response = await request(apiApp())
          .get(`${path}?${invalid.query}`)
          .set("Authorization", `Bearer ${user.plaintextApiKey}`);

        expectError(response, 400, "validation_error");
        expect(response.body.error.details.issues).toEqual([
          expect.objectContaining({ path: invalid.issuePath }),
        ]);
      }
    }

    for (const invalid of invalidQueries) {
      const response = await request(apiApp())
        .get(`/api/v1/api-keys?${invalid.query}`)
        .set("X-Bootstrap-Key", bootstrapApiKey);

      expectError(response, 400, "validation_error");
      expect(response.body.error.details.issues).toEqual([
        expect.objectContaining({ path: invalid.issuePath }),
      ]);
    }
  });

  it("accepts the documented boundary windows (limit=1 and limit=100)", async () => {
    const user = await provision("matrix-pagination-bounds@example.com");
    const fixtures = await createOwnedFixtures(user);

    const listPaths = [
      "/api/v1/endpoints",
      "/api/v1/events",
      "/api/v1/deliveries",
      `/api/v1/deliveries/${fixtures.deliveryId}/attempts`,
    ];

    for (const path of listPaths) {
      for (const limit of [1, 100]) {
        const response = await request(apiApp())
          .get(`${path}?limit=${limit}&offset=0`)
          .set("Authorization", `Bearer ${user.plaintextApiKey}`);

        expect(response.status).toBe(200);
        expect(response.body.pagination).toEqual({
          limit,
          offset: 0,
          total: expect.any(Number),
        });
      }
    }

    for (const limit of [1, 100]) {
      const response = await request(apiApp())
        .get(`/api/v1/api-keys?limit=${limit}&offset=0`)
        .set("X-Bootstrap-Key", bootstrapApiKey);

      expect(response.status).toBe(200);
      expect(response.body.pagination).toEqual({
        limit,
        offset: 0,
        total: expect.any(Number),
      });
    }
  });
});

interface PaginationEnvelope {
  data: Array<Record<string, any>>;
  pagination: { limit: number; offset: number; total: number };
}

function expectPage(
  body: PaginationEnvelope,
  expected: {
    ids: string[];
    limit: number;
    offset: number;
    total: number;
  },
): void {
  expect(body.pagination).toEqual({
    limit: expected.limit,
    offset: expected.offset,
    total: expected.total,
  });
  expect(body.data.map((item) => item.id)).toEqual(expected.ids);
}

describe("D17 pagination behavior across list endpoints", () => {
  function at(base: Date, seconds: number): Date {
    return new Date(base.getTime() + seconds * 1000);
  }

  it("pages and orders events newest first with an unpaginated total", async () => {
    const user = await provision("matrix-page-events@example.com");
    const other = await provision("matrix-page-events-other@example.com");
    const base = new Date("2026-01-01T00:00:00.000Z");
    const ids: string[] = [];

    for (let index = 0; index < 5; index += 1) {
      const event = await prisma.event.create({
        data: {
          userId: user.user.id,
          type: `event.${index}`,
          payload: { index },
          rawPayload: JSON.stringify({ index }),
          createdAt: at(base, index),
        },
        select: { id: true },
      });
      ids.push(event.id);
    }

    await prisma.event.create({
      data: {
        userId: other.user.id,
        type: "other.event",
        payload: {},
        rawPayload: "{}",
        createdAt: at(base, 99),
      },
    });

    const defaults = await request(apiApp())
      .get("/api/v1/events")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expect(defaults.status).toBe(200);
    expectPage(defaults.body, {
      ids: [...ids].reverse(),
      limit: 20,
      offset: 0,
      total: 5,
    });

    const first = await request(apiApp())
      .get("/api/v1/events?limit=2&offset=0")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    const second = await request(apiApp())
      .get("/api/v1/events?limit=2&offset=2")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    const third = await request(apiApp())
      .get("/api/v1/events?limit=2&offset=4")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);

    expectPage(first.body, {
      ids: [ids[4], ids[3]],
      limit: 2,
      offset: 0,
      total: 5,
    });
    expectPage(second.body, {
      ids: [ids[2], ids[1]],
      limit: 2,
      offset: 2,
      total: 5,
    });
    expectPage(third.body, {
      ids: [ids[0]],
      limit: 2,
      offset: 4,
      total: 5,
    });
  });

  it("pages endpoints newest first, excludes soft-deleted rows, and totals only the owner's rows", async () => {
    const user = await provision("matrix-page-endpoints@example.com");
    const other = await provision("matrix-page-endpoints-other@example.com");
    const base = new Date("2026-01-01T00:00:00.000Z");
    const ids: string[] = [];

    for (let index = 0; index < 5; index += 1) {
      const endpoint = await prisma.endpoint.create({
        data: {
          userId: user.user.id,
          url: `https://example.com/${index}`,
          eventTypes: ["order.created"],
          signingSecretCiphertext: encryptSigningSecret(
            generateSigningSecret(),
            secretEncryptionKey,
          ),
          createdAt: at(base, index),
        },
        select: { id: true },
      });
      ids.push(endpoint.id);
    }

    await prisma.endpoint.create({
      data: {
        userId: user.user.id,
        url: "https://example.com/deleted",
        eventTypes: ["order.created"],
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
        deletedAt: at(base, 20),
        createdAt: at(base, 20),
      },
    });

    await prisma.endpoint.create({
      data: {
        userId: other.user.id,
        url: "https://example.com/other",
        eventTypes: ["order.created"],
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
        createdAt: at(base, 30),
      },
    });

    const defaults = await request(apiApp())
      .get("/api/v1/endpoints")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expectPage(defaults.body, {
      ids: [...ids].reverse(),
      limit: 20,
      offset: 0,
      total: 5,
    });

    const second = await request(apiApp())
      .get("/api/v1/endpoints?limit=2&offset=2")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    const last = await request(apiApp())
      .get("/api/v1/endpoints?limit=2&offset=4")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);

    expectPage(second.body, {
      ids: [ids[2], ids[1]],
      limit: 2,
      offset: 2,
      total: 5,
    });
    expectPage(last.body, {
      ids: [ids[0]],
      limit: 2,
      offset: 4,
      total: 5,
    });
  });

  it("pages and filters deliveries while hiding cross-owner rows", async () => {
    const user = await provision("matrix-page-deliveries@example.com");
    const other = await provision("matrix-page-deliveries-other@example.com");
    const base = new Date("2026-01-01T00:00:00.000Z");

    const ownedEndpoint = await prisma.endpoint.create({
      data: {
        userId: user.user.id,
        url: "https://example.com/owned",
        eventTypes: ["order.created"],
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
      },
      select: { id: true },
    });
    const foreignEndpoint = await prisma.endpoint.create({
      data: {
        userId: other.user.id,
        url: "https://example.com/foreign",
        eventTypes: ["order.created"],
        signingSecretCiphertext: encryptSigningSecret(
          generateSigningSecret(),
          secretEncryptionKey,
        ),
      },
      select: { id: true },
    });
    const ownedEvent = await prisma.event.create({
      data: {
        userId: user.user.id,
        type: "order.created",
        payload: {},
        rawPayload: "{}",
      },
      select: { id: true },
    });
    const foreignEvent = await prisma.event.create({
      data: {
        userId: other.user.id,
        type: "order.created",
        payload: {},
        rawPayload: "{}",
      },
      select: { id: true },
    });

    const statuses = ["pending", "success", "retrying", "failed", "failed"];
    const ids: string[] = [];

    for (let index = 0; index < statuses.length; index += 1) {
      const delivery = await prisma.delivery.create({
        data: {
          eventId: ownedEvent.id,
          endpointId: ownedEndpoint.id,
          status: statuses[index],
          createdAt: at(base, index),
        },
        select: { id: true },
      });
      ids.push(delivery.id);
    }

    // Event owned by the caller but endpoint owned by someone else is hidden.
    await prisma.delivery.create({
      data: {
        eventId: ownedEvent.id,
        endpointId: foreignEndpoint.id,
        status: "failed",
        createdAt: at(base, 50),
      },
    });
    // Delivery fully owned by someone else is hidden.
    await prisma.delivery.create({
      data: {
        eventId: foreignEvent.id,
        endpointId: foreignEndpoint.id,
        status: "failed",
        createdAt: at(base, 60),
      },
    });

    const defaults = await request(apiApp())
      .get("/api/v1/deliveries")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expectPage(defaults.body, {
      ids: [...ids].reverse(),
      limit: 20,
      offset: 0,
      total: 5,
    });

    const second = await request(apiApp())
      .get("/api/v1/deliveries?limit=2&offset=2")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expectPage(second.body, {
      ids: [ids[2], ids[1]],
      limit: 2,
      offset: 2,
      total: 5,
    });

    const filtered = await request(apiApp())
      .get("/api/v1/deliveries?status=failed&limit=1&offset=1")
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expect(filtered.status).toBe(200);
    expectPage(filtered.body, {
      ids: [ids[3]],
      limit: 1,
      offset: 1,
      total: 2,
    });

    for (const status of ["pending", "success", "retrying", "failed"]) {
      const response = await request(apiApp())
        .get(`/api/v1/deliveries?status=${status}`)
        .set("Authorization", `Bearer ${user.plaintextApiKey}`);
      expect(response.status).toBe(200);
    }
  });

  it("pages and orders delivery attempts newest first with an unpaginated total", async () => {
    const user = await provision("matrix-page-attempts@example.com");
    const fixtures = await createOwnedFixtures(user);
    const base = new Date("2026-01-01T00:00:00.000Z");
    const ids: string[] = [];

    for (let attemptNumber = 1; attemptNumber <= 5; attemptNumber += 1) {
      const attempt = await prisma.deliveryAttempt.create({
        data: {
          deliveryId: fixtures.deliveryId,
          attemptNumber,
          statusCode: 500,
          classification: "retryable",
          createdAt: at(base, attemptNumber),
        },
        select: { id: true },
      });
      ids.push(attempt.id);
    }

    const defaults = await request(apiApp())
      .get(`/api/v1/deliveries/${fixtures.deliveryId}/attempts`)
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expect(defaults.status).toBe(200);
    expectPagesAttempts(defaults.body, {
      ids: [...ids].reverse(),
      attemptNumbers: [5, 4, 3, 2, 1],
      limit: 20,
      offset: 0,
      total: 5,
    });

    const second = await request(apiApp())
      .get(
        `/api/v1/deliveries/${fixtures.deliveryId}/attempts?limit=2&offset=2`,
      )
      .set("Authorization", `Bearer ${user.plaintextApiKey}`);
    expect(second.status).toBe(200);
    expectPagesAttempts(second.body, {
      ids: [ids[2], ids[1]],
      attemptNumbers: [3, 2],
      limit: 2,
      offset: 2,
      total: 5,
    });
  });

  it("pages the admin API-key list across users newest first", async () => {
    const target = await prisma.user.create({
      data: { email: "matrix-page-keys@example.com" },
      select: { id: true },
    });
    const base = new Date("2026-01-01T00:00:00.000Z");
    const ids: string[] = [];

    for (let index = 0; index < 5; index += 1) {
      const key = await prisma.apiKey.create({
        data: {
          userId: target.id,
          keyHash: randomBytes(32).toString("hex"),
          prefix: "whk_0000",
          lastFour: String(1000 + index),
          createdAt: at(base, index),
        },
        select: { id: true },
      });
      ids.push(key.id);
    }

    const defaults = await request(apiApp())
      .get("/api/v1/api-keys")
      .set("X-Bootstrap-Key", bootstrapApiKey);
    expect(defaults.status).toBe(200);
    expectPage(defaults.body, {
      ids: [...ids].reverse(),
      limit: 20,
      offset: 0,
      total: 5,
    });

    const second = await request(apiApp())
      .get("/api/v1/api-keys?limit=2&offset=2")
      .set("X-Bootstrap-Key", bootstrapApiKey);
    expectPage(second.body, {
      ids: [ids[2], ids[1]],
      limit: 2,
      offset: 2,
      total: 5,
    });
  });
});

function expectPagesAttempts(
  body: PaginationEnvelope,
  expected: {
    ids: string[];
    attemptNumbers: number[];
    limit: number;
    offset: number;
    total: number;
  },
): void {
  expectPage(body, {
    ids: expected.ids,
    limit: expected.limit,
    offset: expected.offset,
    total: expected.total,
  });
  expect(body.data.map((attempt) => attempt.attempt_number)).toEqual(
    expected.attemptNumbers,
  );
}
