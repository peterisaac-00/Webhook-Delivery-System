import type { IncomingHttpHeaders } from "node:http";

import { describe, expect, it } from "vitest";

import {
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
  WEBHOOK_TIMESTAMP_HEADER,
} from "../../src/deliveries/signature";
import { verifyWebhookSignature } from "../../src/deliveries/verify-signature";
import {
  sendDeliveryRequest,
  type SendDeliveryRequestInput,
} from "../../src/worker/delivery-request";
import {
  readRequestBody,
  startHttpReceiver,
} from "../support/http-receiver";
import { PERMISSIVE_SSRF } from "../support/ssrf";
import { startTlsSniRecorder } from "../support/tls-receiver";

/**
 * M3.5 adversarial security matrix. These tests drive the real delivery client
 * and verifier; persistence and redirect classification are already covered by
 * the worker suites.
 */
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const SIGNING_SECRET = "whsec_security-test-secret";
const TIMESTAMP = 1_700_000_000;

function deliveryInput(
  overrides: Partial<SendDeliveryRequestInput> &
    Pick<SendDeliveryRequestInput, "url">,
): SendDeliveryRequestInput {
  return {
    eventId: EVENT_ID,
    signingSecret: SIGNING_SECRET,
    timestampSeconds: TIMESTAMP,
    payload: "{}",
    timeoutMs: 1_000,
    ...overrides,
  };
}

describe("SSRF delivery-time blocking", () => {
  const BLOCKED_TARGETS = [
    "http://127.0.0.1/hook",
    "http://127.255.255.254/hook",
    "http://10.0.0.1/hook",
    "http://172.16.0.1/hook",
    "http://172.31.255.255/hook",
    "http://192.168.1.1/hook",
    "http://169.254.1.1/hook",
    "http://0.0.0.0/hook",
    "http://[::1]/hook",
    "http://[fc00::1]/hook",
    "http://[fd12:3456:789a::1]/hook",
    "http://[fe80::1]/hook",
    "http://[::]/hook",
    "http://[::ffff:127.0.0.1]/hook",
    "http://[::ffff:10.0.0.1]/hook",
    "http://[::ffff:169.254.1.1]/hook",
    "http://[::127.0.0.1]/hook",
  ];

  it.each(BLOCKED_TARGETS)("blocks %s before a connection is made", async (url) => {
    const result = await sendDeliveryRequest(deliveryInput({ url }));

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });

  it("blocks localhost after resolving it to a loopback address", async () => {
    const result = await sendDeliveryRequest(
      deliveryInput({
        url: "http://localhost/hook",
        ssrf: {
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        },
      }),
    );

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });
});

describe("SSRF mixed DNS answers", () => {
  it("fails closed when a public IPv4 answer is mixed with a private one", async () => {
    const result = await sendDeliveryRequest(
      deliveryInput({
        url: "http://mixed-v4.example/hook",
        ssrf: {
          lookup: async () => [
            { address: "93.184.216.34", family: 4 },
            { address: "10.0.0.7", family: 4 },
          ],
        },
      }),
    );

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });

  it("fails closed when a public IPv6 answer is mixed with a loopback one", async () => {
    const result = await sendDeliveryRequest(
      deliveryInput({
        url: "http://mixed-v6.example/hook",
        ssrf: {
          lookup: async () => [
            { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
            { address: "::1", family: 6 },
          ],
        },
      }),
    );

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });

  it("fails closed when a public IPv4 answer is mixed with a link-local IPv6 one", async () => {
    const result = await sendDeliveryRequest(
      deliveryInput({
        url: "http://mixed-family.example/hook",
        ssrf: {
          lookup: async () => [
            { address: "93.184.216.34", family: 4 },
            { address: "fe80::1", family: 6 },
          ],
        },
      }),
    );

    expect(result).toEqual({
      kind: "error",
      errorCode: "ssrf_blocked",
      message: "Endpoint URL is not allowed",
    });
  });
});

describe("pinned connections", () => {
  it("connects to the validated IP while preserving the original Host header", async () => {
    const received: { host?: string; path?: string; body?: string } = {};
    const receiver = await startHttpReceiver(async (request, response) => {
      received.host = String(request.headers.host ?? "");
      received.path = request.url;
      received.body = await readRequestBody(request);
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("pinned");
    });

    try {
      const { port } = new URL(receiver.url);
      const result = await sendDeliveryRequest(
        deliveryInput({
          url: `http://pinned.example:${port}/hook?source=security`,
          ssrf: {
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            classifyAddress: () => null,
          },
        }),
      );

      expect(result).toEqual({
        kind: "response",
        statusCode: 200,
        responseBody: "pinned",
      });
      expect(received).toEqual({
        host: `pinned.example:${port}`,
        path: "/hook?source=security",
        body: "{}",
      });
    } finally {
      await receiver.close();
    }
  });

  it("keeps the original hostname as TLS SNI while pinning the socket address", async () => {
    const recorder = await startTlsSniRecorder();

    try {
      const result = await sendDeliveryRequest(
        deliveryInput({
          url: `https://pinned.example:${recorder.port}/hook`,
          timeoutMs: 2_000,
          ssrf: {
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            classifyAddress: () => null,
          },
        }),
      );

      // The recorder presents no certificate, so the handshake fails after the
      // ClientHello; the transport still reports a retryable network error.
      expect(result.kind).toBe("error");

      if (result.kind === "error") {
        expect(result.errorCode).toBe("network_error");
      }

      expect(recorder.sniNames).toEqual(["pinned.example"]);
    } finally {
      await recorder.close();
    }
  });

  it("omits TLS SNI for an IP-literal target", async () => {
    const recorder = await startTlsSniRecorder();

    try {
      const result = await sendDeliveryRequest(
        deliveryInput({
          url: `https://127.0.0.1:${recorder.port}/hook`,
          timeoutMs: 2_000,
          ssrf: { classifyAddress: () => null },
        }),
      );

      expect(result.kind).toBe("error");
      expect(recorder.sniNames).toEqual([]);
    } finally {
      await recorder.close();
    }
  });
});

describe("redirect handling", () => {
  it("returns a 3xx response without following it", async () => {
    let followed = 0;
    const destination = await startHttpReceiver((_request, response) => {
      followed += 1;
      response.end("followed");
    });
    const redirector = await startHttpReceiver((_request, response) => {
      response.writeHead(302, { Location: `${destination.url}/landing` });
      response.end("moved");
    });

    try {
      const result = await sendDeliveryRequest(
        deliveryInput({
          url: `${redirector.url}/hook`,
          ssrf: PERMISSIVE_SSRF,
        }),
      );

      expect(result).toEqual({
        kind: "response",
        statusCode: 302,
        responseBody: "moved",
      });
      expect(followed).toBe(0);
    } finally {
      await redirector.close();
      await destination.close();
    }
  });
});

describe("signature integrity and replay", () => {
  it("accepts a genuine delivery and rejects tampering, the wrong secret, and replayed captures", async () => {
    const received: { headers: IncomingHttpHeaders; body?: string } = {
      headers: {},
    };
    const receiver = await startHttpReceiver(async (request, response) => {
      received.headers = request.headers;
      received.body = await readRequestBody(request);
      response.writeHead(204);
      response.end();
    });

    try {
      const payload = '{ "order": "A-1",\n  "items": [1, 2] }';
      const result = await sendDeliveryRequest(
        deliveryInput({
          url: `${receiver.url}/hook`,
          payload,
          ssrf: PERMISSIVE_SSRF,
        }),
      );

      expect(result).toEqual({
        kind: "response",
        statusCode: 204,
        responseBody: "",
      });

      const body = received.body ?? "";
      const timestampHeader =
        received.headers[WEBHOOK_TIMESTAMP_HEADER.toLowerCase()];
      const signatureHeader =
        received.headers[WEBHOOK_SIGNATURE_HEADER.toLowerCase()];

      expect(received.headers[WEBHOOK_EVENT_ID_HEADER.toLowerCase()]).toBe(
        EVENT_ID,
      );

      const timestampSeconds = Number(
        Array.isArray(timestampHeader) ? timestampHeader[0] : timestampHeader,
      );
      const signature = String(
        Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader,
      );

      expect(timestampSeconds).toBe(TIMESTAMP);
      expect(signature).toMatch(/^[0-9a-f]{64}$/);

      const genuine = verifyWebhookSignature({
        secret: SIGNING_SECRET,
        timestampSeconds,
        rawBody: body,
        signature,
        nowSeconds: TIMESTAMP,
      });

      expect(genuine.valid).toBe(true);

      // Tampered payload inside the freshness window.
      expect(
        verifyWebhookSignature({
          secret: SIGNING_SECRET,
          timestampSeconds,
          rawBody: body.replace("A-1", "A-2"),
          signature,
          nowSeconds: TIMESTAMP,
        }),
      ).toMatchObject({ valid: false, code: "signature_mismatch" });

      // Tampered timestamp inside the freshness window.
      expect(
        verifyWebhookSignature({
          secret: SIGNING_SECRET,
          timestampSeconds: timestampSeconds + 1,
          rawBody: body,
          signature,
          nowSeconds: TIMESTAMP,
        }),
      ).toMatchObject({ valid: false, code: "signature_mismatch" });

      // A receiver using the wrong secret rejects the genuine capture.
      expect(
        verifyWebhookSignature({
          secret: "whsec_wrong-secret",
          timestampSeconds,
          rawBody: body,
          signature,
          nowSeconds: TIMESTAMP,
        }),
      ).toMatchObject({ valid: false, code: "signature_mismatch" });

      // Replay after the freshness window.
      expect(
        verifyWebhookSignature({
          secret: SIGNING_SECRET,
          timestampSeconds,
          rawBody: body,
          signature,
          nowSeconds: TIMESTAMP + WEBHOOK_SIGNATURE_TOLERANCE_SECONDS + 1,
        }),
      ).toMatchObject({ valid: false, code: "stale_timestamp" });

      // A capture used before its signed clock is also rejected.
      expect(
        verifyWebhookSignature({
          secret: SIGNING_SECRET,
          timestampSeconds,
          rawBody: body,
          signature,
          nowSeconds: TIMESTAMP - WEBHOOK_SIGNATURE_TOLERANCE_SECONDS - 1,
        }),
      ).toMatchObject({ valid: false, code: "future_timestamp" });
    } finally {
      await receiver.close();
    }
  });
});
