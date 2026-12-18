import { randomUUID } from "node:crypto";

import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { generateApiKey } from "../../src/auth/api-key";
import { generateSigningSecret } from "../../src/endpoints/signing-secret";
import { createApp } from "../../src/http/app";
import { setRequestLogContext } from "../../src/logging/http";
import { REDACTED_VALUE } from "../../src/security/redaction";
import { createLogCapture } from "../support/log-capture";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("structured logger", () => {
  it("writes one Pino JSON object per log call", () => {
    const capture = createLogCapture();

    capture.logger.info({ event_id: randomUUID() }, "Hello structured logs");

    expect(capture.lines).toHaveLength(1);
    const [line] = capture.lines;
    expect(line).toBeDefined();
    const record = JSON.parse(line as string) as Record<string, unknown>;

    expect(record).toMatchObject({
      level: 30,
      msg: "Hello structured logs",
      pid: expect.any(Number),
      hostname: expect.any(String),
    });
    expect(typeof record["time"]).toBe("number");
    expect(record["event_id"]).toMatch(UUID_PATTERN);
  });

  it("redacts credentials, secrets, payloads, and error text from fields and messages", () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const signingSecret = generateSigningSecret();
    const bootstrapKey = `bootstrap-${randomUUID()}`;
    const payloadMarker = `payload-marker-${randomUUID()}`;
    const responseMarker = `response-marker-${randomUUID()}`;
    const ciphertextMarker = `ciphertext-${randomUUID()}`;

    capture.logger.info(
      {
        authorization: `Bearer ${key}`,
        "x-bootstrap-key": bootstrapKey,
        headers: {
          authorization: `Bearer ${key}`,
          "x-bootstrap-key": bootstrapKey,
          accept: "application/json",
        },
        api_key: key,
        signing_secret: signingSecret,
        signingSecretCiphertext: ciphertextMarker,
        payload: { marker: payloadMarker },
        rawPayload: JSON.stringify({ marker: payloadMarker }),
        response_body: responseMarker,
        context: {
          nested: {
            signingSecret,
            note: `leaked ${signingSecret} and ${key} through X-Bootstrap-Key: ${bootstrapKey}`,
          },
        },
        err: new Error(
          `db failed for ${signingSecret} and ${key} using X-Bootstrap-Key: ${bootstrapKey}`,
        ),
      },
      `failed with ${key} and ${signingSecret}`,
    );

    expect(capture.lines).toHaveLength(1);
    const record = capture.records()[0];
    expect(record).toBeDefined();
    expect(record?.level).toBe(30);
    expect(record?.msg).toBe(
      `failed with ${REDACTED_VALUE} and ${REDACTED_VALUE}`,
    );
    expect(record?.["authorization"]).toBe(REDACTED_VALUE);
    expect(record?.["x-bootstrap-key"]).toBe(REDACTED_VALUE);
    expect(record?.["headers"]).toMatchObject({
      authorization: REDACTED_VALUE,
      "x-bootstrap-key": REDACTED_VALUE,
      accept: "application/json",
    });
    expect(record?.["api_key"]).toBe(REDACTED_VALUE);
    expect(record?.["signing_secret"]).toBe(REDACTED_VALUE);
    expect(record?.["signingSecretCiphertext"]).toBe(REDACTED_VALUE);
    expect(record?.["payload"]).toBe(REDACTED_VALUE);
    expect(record?.["rawPayload"]).toBe(REDACTED_VALUE);
    expect(record?.["response_body"]).toBe(REDACTED_VALUE);
    expect(
      (record?.["context"] as { nested: Record<string, unknown> }).nested,
    ).toMatchObject({
      signingSecret: REDACTED_VALUE,
      note: `leaked ${REDACTED_VALUE} and ${REDACTED_VALUE} through X-Bootstrap-Key: ${REDACTED_VALUE}`,
    });
    expect(record?.["err"]).toMatchObject({ type: "Error" });
    expect(JSON.stringify(record?.["err"])).toContain(REDACTED_VALUE);

    const output = capture.text();
    for (const forbidden of [
      key,
      signingSecret,
      bootstrapKey,
      payloadMarker,
      responseMarker,
      ciphertextMarker,
    ]) {
      expect(output).not.toContain(forbidden);
    }
  });

  it("redacts secrets passed through printf-style message arguments", () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const signingSecret = generateSigningSecret();

    capture.logger.warn("credentials %s and %s failed", key, signingSecret);

    const record = capture.records()[0];
    expect(record?.msg).toBe(
      `credentials ${REDACTED_VALUE} and ${REDACTED_VALUE} failed`,
    );
    expect(capture.text()).not.toContain(key);
    expect(capture.text()).not.toContain(signingSecret);
  });

  it("preserves trace identifiers and numeric delivery metadata", () => {
    const capture = createLogCapture();
    const fields = {
      request_id: randomUUID(),
      job_id: randomUUID(),
      event_id: randomUUID(),
      delivery_id: randomUUID(),
      attempt_id: randomUUID(),
      endpoint_id: randomUUID(),
      delivery_count: 1,
      attempt_number: 2,
      status_code: 503,
      error_code: "http_5xx",
      classification: "retryable",
      delivery_status: "retrying",
      retry_delay_ms: 1500,
      next_attempt_at: "2026-12-18T00:00:00.000Z",
    };

    capture.logger.warn(fields, "Delivery retry scheduled");

    expect(capture.records()[0]).toMatchObject(fields);
  });
});

describe("HTTP request logging", () => {
  it("assigns a request ID, returns it as X-Request-Id, and redacts headers and bodies", async () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const bootstrapKey = `bootstrap-${randomUUID()}`;
    const payloadMarker = `payload-marker-${randomUUID()}`;
    const eventId = randomUUID();
    const deliveryId = randomUUID();
    const routes = Router();

    routes.post("/test-echo", (requestObject, response) => {
      setRequestLogContext(requestObject, {
        event_id: eventId,
        delivery_id: deliveryId,
        delivery_count: 1,
      });
      response.status(201).json({ ok: true });
    });

    const app = createApp({ logger: capture.logger, routes });
    const response = await request(app)
      .post("/test-echo")
      .set("Authorization", `Bearer ${key}`)
      .set("X-Bootstrap-Key", bootstrapKey)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ payload: { marker: payloadMarker } }));

    expect(response.status).toBe(201);
    const requestId = response.headers["x-request-id"];
    expect(requestId).toMatch(UUID_PATTERN);

    const records = capture.records();
    const completion = records.find(
      (record) => record.msg === "request completed",
    );
    expect(completion).toBeDefined();
    expect(completion).toMatchObject({
      level: 30,
      request_id: requestId,
      event_id: eventId,
      delivery_id: deliveryId,
      delivery_count: 1,
      res: { statusCode: 201 },
    });
    expect(completion?.["req"]).toMatchObject({
      id: requestId,
      method: "POST",
      url: "/test-echo",
    });
    const headers = (
      completion?.["req"] as { headers: Record<string, unknown> }
    ).headers;
    expect(headers["authorization"]).toBe(REDACTED_VALUE);
    expect(headers["x-bootstrap-key"]).toBe(REDACTED_VALUE);

    const output = capture.text();
    expect(output).not.toContain(key);
    expect(output).not.toContain(bootstrapKey);
    expect(output).not.toContain(payloadMarker);
  });

  it("logs internal errors with redacted details and keeps them out of the response", async () => {
    const capture = createLogCapture();
    const { key } = generateApiKey();
    const signingSecret = generateSigningSecret();
    const routes = Router();

    routes.get("/boom", () => {
      throw new Error(`internal failure ${signingSecret} for ${key}`);
    });

    const app = createApp({ logger: capture.logger, routes });
    const response = await request(app)
      .get("/boom")
      .set("Authorization", `Bearer ${key}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    });

    const requestId = response.headers["x-request-id"];
    expect(requestId).toMatch(UUID_PATTERN);

    const records = capture.records();
    const errorLog = records.find(
      (record) => record.msg === "Unhandled request error",
    );
    expect(errorLog).toMatchObject({
      level: 50,
      request_id: requestId,
      err: { type: "Error" },
    });
    expect(JSON.stringify(errorLog?.["err"])).toContain(REDACTED_VALUE);

    const completion = records.find(
      (record) => record.msg === "request errored",
    );
    expect(completion).toMatchObject({
      level: 50,
      request_id: requestId,
      res: { statusCode: 500 },
    });

    const output = capture.text();
    expect(output).not.toContain(signingSecret);
    expect(output).not.toContain(key);
    expect(JSON.stringify(response.body)).not.toContain(signingSecret);
    expect(JSON.stringify(response.body)).not.toContain(key);
  });
});
