import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  DELIVERY_REQUEST_TIMEOUT_MS,
  sendDeliveryRequest,
  RESPONSE_BODY_MAX_BYTES,
  type SendDeliveryRequestInput,
} from "../../src/worker/delivery-request";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { PERMISSIVE_SSRF } from "../support/ssrf";

const SIGNING_SECRET = "whsec_request-test-secret";
const TIMESTAMP = 1_700_000_000;

/** Existing request-contract tests target loopback receivers. */
function send(input: SendDeliveryRequestInput) {
  return sendDeliveryRequest({ ...input, ssrf: PERMISSIVE_SSRF });
}

describe("sendDeliveryRequest", () => {
  it("uses the documented 10-second default timeout", () => {
    expect(DELIVERY_REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  it("sends a POST with the event ID header and the exact raw payload", async () => {
    const received: {
      method?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: string;
    } = {};

    const receiver = await startHttpReceiver(async (request, response) => {
      received.method = request.method;
      received.headers = request.headers;
      received.body = await readRequestBody(request);
      response.writeHead(201, { "Content-Type": "text/plain" });
      response.end("created");
    });

    const payload = '{ "order": "A-1",\n  "items": [1, 2] }';

    try {
      const result = await send({
        url: receiver.url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload,
        timeoutMs: 1_000,
      });

      expect(result).toEqual({
        kind: "response",
        statusCode: 201,
        responseBody: "created",
      });
      expect(received.method).toBe("POST");
      expect(received.headers?.["content-type"]).toBe("application/json");
      expect(received.headers?.["x-webhook-event-id"]).toBe(
        "11111111-1111-4111-8111-111111111111",
      );
      expect(received.headers?.["x-webhook-timestamp"]).toBe(String(TIMESTAMP));
      expect(received.headers?.["x-webhook-signature"]).toBe(
        createHmac("sha256", Buffer.from(SIGNING_SECRET, "utf8"))
          .update(`${TIMESTAMP}.${payload}`, "utf8")
          .digest("hex"),
      );
      expect(received.body).toBe(payload);
    } finally {
      await receiver.close();
    }
  });

  it("does not follow redirects", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(302, { Location: "http://127.0.0.1:1/elsewhere" });
      response.end("moved");
    });

    try {
      const result = await send({
        url: receiver.url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload: "{}",
        timeoutMs: 1_000,
      });

      expect(result).toEqual({
        kind: "response",
        statusCode: 302,
        responseBody: "moved",
      });
    } finally {
      await receiver.close();
    }
  });

  it("caps the response body while reading", async () => {
    const oversized = "a".repeat(RESPONSE_BODY_MAX_BYTES + 4_000);

    const receiver = await startHttpReceiver((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(oversized);
    });

    try {
      const result = await send({
        url: receiver.url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload: "{}",
        timeoutMs: 5_000,
      });

      expect(result.kind).toBe("response");

      if (result.kind === "response") {
        expect(result.responseBody).toHaveLength(RESPONSE_BODY_MAX_BYTES);
        expect(result.responseBody).toBe(oversized.slice(0, RESPONSE_BODY_MAX_BYTES));
      }
    } finally {
      await receiver.close();
    }
  });

  it("reports a timeout when the target does not answer", async () => {
    const receiver = await startHttpReceiver(() => {
      // Intentionally never respond.
    });

    try {
      const result = await send({
        url: receiver.url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload: "{}",
        timeoutMs: 50,
      });

      expect(result).toEqual({
        kind: "error",
        errorCode: "timeout",
        message: "Request timed out after 50 ms",
      });
    } finally {
      await receiver.close();
    }
  });

  it("reports a network error when the target is unreachable", async () => {
    const receiver = await startHttpReceiver((_request, response) => {
      response.end("unused");
    });
    await receiver.close();

    const result = await send({
      url: receiver.url,
      eventId: "11111111-1111-4111-8111-111111111111",
      signingSecret: SIGNING_SECRET,
      timestampSeconds: TIMESTAMP,
      payload: "{}",
      timeoutMs: 1_000,
    });

    expect(result.kind).toBe("error");

    if (result.kind === "error") {
      expect(result.errorCode).toBe("network_error");
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("rejects a blocked target before any connection is made", async () => {
    let received = 0;
    const receiver = await startHttpReceiver((_request, response) => {
      received += 1;
      response.end("unused");
    });

    try {
      const result = await sendDeliveryRequest({
        url: receiver.url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload: "{}",
        timeoutMs: 1_000,
      });

      expect(result).toEqual({
        kind: "error",
        errorCode: "ssrf_blocked",
        message: "Endpoint URL is not allowed",
      });
      expect(received).toBe(0);
    } finally {
      await receiver.close();
    }
  });

  it("fails closed when a mixed DNS answer contains a blocked address", async () => {
    const result = await sendDeliveryRequest({
      url: "http://mixed.example/hook",
      eventId: "11111111-1111-4111-8111-111111111111",
      signingSecret: SIGNING_SECRET,
      timestampSeconds: TIMESTAMP,
      payload: "{}",
      timeoutMs: 1_000,
      ssrf: {
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.7", family: 4 },
        ],
      },
    });

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });

  it("reports DNS failure as a retryable network error", async () => {
    const result = await sendDeliveryRequest({
      url: "http://unresolvable.example/hook",
      eventId: "11111111-1111-4111-8111-111111111111",
      signingSecret: SIGNING_SECRET,
      timestampSeconds: TIMESTAMP,
      payload: "{}",
      timeoutMs: 1_000,
      ssrf: {
        lookup: async () => {
          throw new Error("ENOTFOUND");
        },
      },
    });

    expect(result).toEqual({
      kind: "error",
      errorCode: "network_error",
      message: "Could not resolve endpoint hostname",
    });
  });

  it("reports DNS resolution timeout as a retryable network error", async () => {
    const result = await sendDeliveryRequest({
      url: "http://slow-dns.example/hook",
      eventId: "11111111-1111-4111-8111-111111111111",
      signingSecret: SIGNING_SECRET,
      timestampSeconds: TIMESTAMP,
      payload: "{}",
      timeoutMs: 25,
      ssrf: {
        lookup: () => new Promise(() => undefined),
      },
    });

    expect(result).toEqual({
      kind: "error",
      errorCode: "network_error",
      message: "DNS resolution timed out",
    });
  });

  it("pins the connection to the validated address while preserving Host", async () => {
    const received: { host?: string; path?: string; body?: string } = {};
    const receiver = await startHttpReceiver(async (request, response) => {
      received.host = String(request.headers.host ?? "");
      received.path = request.url;
      received.body = await readRequestBody(request);
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("pinned");
    });

    try {
      const receiverUrl = new URL(receiver.url);
      const url = `http://pinned.example:${receiverUrl.port}/hook?source=test`;

      const result = await sendDeliveryRequest({
        url,
        eventId: "11111111-1111-4111-8111-111111111111",
        signingSecret: SIGNING_SECRET,
        timestampSeconds: TIMESTAMP,
        payload: "{}",
        timeoutMs: 1_000,
        ssrf: {
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
          // The test receiver is loopback; keep the real resolution path but
          // allow the test target so the pinned connection can be observed.
          classifyAddress: () => null,
        },
      });

      expect(result).toEqual({
        kind: "response",
        statusCode: 200,
        responseBody: "pinned",
      });
      expect(received).toEqual({
        host: `pinned.example:${receiverUrl.port}`,
        path: "/hook?source=test",
        body: "{}",
      });
    } finally {
      await receiver.close();
    }
  });
});
