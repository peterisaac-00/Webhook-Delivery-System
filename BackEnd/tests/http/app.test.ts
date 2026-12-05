import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createApp, MAX_REQUEST_BODY_BYTES } from "../../src/http/app";
import { AppError } from "../../src/http/errors";

function appWithRoutes(): ReturnType<typeof createApp> {
  const routes = Router();

  routes.get("/boom", () => {
    throw new AppError(409, "conflict", "Resource already exists", {
      field: "email",
    });
  });

  routes.get("/zod", () => {
    const result = z.object({ type: z.string() }).safeParse({});
    if (result.success) {
      throw new Error("Expected validation to fail");
    }
    throw result.error;
  });

  routes.post("/echo", (request_, response) => {
    response.json(request_.body);
  });

  return createApp({ routes });
}

describe("createApp", () => {
  it("returns the D18 shape for unknown routes", async () => {
    const response = await request(appWithRoutes()).get("/missing");

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.body).toEqual({
      error: {
        code: "not_found",
        message: "Route not found: GET /missing",
      },
    });
  });

  it("maps an AppError to its status, code, message, and details", async () => {
    const response = await request(appWithRoutes()).get("/boom");

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: {
        code: "conflict",
        message: "Resource already exists",
        details: { field: "email" },
      },
    });
  });

  it("maps a ZodError to a validation_error with issue details", async () => {
    const response = await request(appWithRoutes()).get("/zod");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("validation_error");
    expect(response.body.error.message).toBe("Request validation failed");
    expect(response.body.error.details.issues).toEqual([
      expect.objectContaining({ path: "type" }),
    ]);
  });

  it("maps malformed JSON to validation_error", async () => {
    const response = await request(appWithRoutes())
      .post("/echo")
      .set("Content-Type", "application/json")
      .send('{"type":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: "validation_error",
        message: "Request body is not valid JSON",
      },
    });
  });

  it("maps an oversized body to payload_too_large", async () => {
    const response = await request(appWithRoutes())
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ payload: "x".repeat(MAX_REQUEST_BODY_BYTES) }));

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: {
        code: "payload_too_large",
        message: "Request body is too large",
      },
    });
  });

  it("parses valid JSON bodies", async () => {
    const response = await request(appWithRoutes())
      .post("/echo")
      .send({ type: "invoice.paid", payload: { amount: 10 } });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      type: "invoice.paid",
      payload: { amount: 10 },
    });
  });

  it("does not advertise Express in responses", async () => {
    const response = await request(appWithRoutes()).get("/missing");

    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
