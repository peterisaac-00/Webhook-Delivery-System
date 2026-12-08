import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { RequestOptions } from "node:https";

import { createWebhookSignatureHeaders } from "../deliveries/signature.js";
import {
  createPinnedLookup,
  resolveAndValidateTarget,
  SsrfBlockedError,
  SsrfResolutionError,
  type SsrfOptions,
} from "../security/ssrf.js";

/**
 * Delivery HTTP contract from D13/D14/D25:
 *   - POST with Content-Type: application/json
 *   - body is the event's stored `raw_payload` (byte-exact, never re-serialized)
 *   - X-Webhook-Event-Id, X-Webhook-Timestamp, and X-Webhook-Signature
 *   - resolve and validate every A/AAAA record before connecting (SSRF)
 *   - pin the connection to the validated address while keeping the original
 *     hostname for the Host header and TLS SNI
 *   - redirects are not followed
 *   - a 4,096-byte response body cap is enforced while reading
 *   - the 10-second deadline starts before DNS validation
 */
export const DELIVERY_REQUEST_TIMEOUT_MS = 10_000;
export const RESPONSE_BODY_MAX_BYTES = 4_096;

/** Node accepts these socket options even though the HTTP types omit them. */
interface PinnedRequestOptions extends RequestOptions {
  autoSelectFamily?: boolean;
  autoSelectFamilyAttemptTimeout?: number;
}

export interface SendDeliveryRequestInput {
  url: string;
  eventId: string;
  /** Exact event `raw_payload` text stored at ingestion. */
  payload: string;
  /** Complete endpoint signing secret, including the `whsec_` prefix. */
  signingSecret: string;
  /** Override for tests; production signs with the current Unix second. */
  timestampSeconds?: number;
  /** Override for tests; production always uses the 10-second default. */
  timeoutMs?: number;
  /** Test seam for deterministic resolution/classification. */
  ssrf?: SsrfOptions;
}

export type DeliveryRequestErrorCode =
  | "timeout"
  | "network_error"
  | "ssrf_blocked";

export type DeliveryRequestResult =
  | {
      kind: "response";
      statusCode: number;
      responseBody: string;
    }
  | {
      kind: "error";
      errorCode: DeliveryRequestErrorCode;
      message: string;
    };

class DnsDeadlineError extends Error {
  constructor() {
    super("DNS resolution timed out");
    this.name = "DnsDeadlineError";
  }
}

function objectName(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  const name = (value as { name?: unknown }).name;
  return typeof name === "string" ? name : undefined;
}

function objectMessage(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  const message = (value as { message?: unknown }).message;
  return typeof message === "string" ? message : undefined;
}

/**
 * `AbortSignal.timeout` rejects with a DOMException named `TimeoutError`; a
 * few undici errors wrap the cause. Walk a short cause chain so both shapes are
 * recognised as a timeout rather than a generic network error.
 */
function isTimeoutError(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    const name = objectName(current);

    if (name === "TimeoutError" || name === "AbortError") {
      return true;
    }

    if (typeof current !== "object" || current === null) {
      return false;
    }

    current = (current as { cause?: unknown }).cause;
  }

  return false;
}

function timeoutResult(timeoutMs: number): DeliveryRequestResult {
  return {
    kind: "error",
    errorCode: "timeout",
    message: `Request timed out after ${timeoutMs} ms`,
  };
}

function failure(
  error: unknown,
  timeoutMs: number,
  timedOut: boolean,
): DeliveryRequestResult {
  if (timedOut || isTimeoutError(error)) {
    return timeoutResult(timeoutMs);
  }

  return {
    kind: "error",
    errorCode: "network_error",
    message: objectMessage(error) ?? "Unknown network error",
  };
}

function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DnsDeadlineError()), timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Reads at most `maxBytes` from the response stream, then destroys the stream so
 * an oversized body is never fully buffered (D25/D34).
 */
function readResponseBody(
  response: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = (): void => {
      response.off("data", onData);
      response.off("end", onEnd);
      response.off("error", onError);
      response.off("aborted", onAborted);
    };

    const finish = (done: () => void): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      done();
    };

    const decode = (): string =>
      new TextDecoder("utf-8").decode(
        Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))),
      );

    function onData(chunk: Buffer): void {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const take = Math.min(buffer.length, maxBytes - total);

      if (take > 0) {
        chunks.push(buffer.subarray(0, take));
        total += take;
      }

      if (total >= maxBytes) {
        finish(() => {
          response.pause();
          // The cap is enforced by closing early; swallow the resulting stream
          // error so it cannot surface as an unhandled event.
          response.once("error", () => undefined);
          response.destroy();
          resolve(decode());
        });
      }
    }

    function onEnd(): void {
      finish(() => resolve(decode()));
    }

    function onError(error: Error): void {
      finish(() => reject(error));
    }

    function onAborted(): void {
      finish(() => reject(new Error("Response aborted")));
    }

    response.on("data", onData);
    response.once("end", onEnd);
    response.once("error", onError);
    response.once("aborted", onAborted);
  });
}

/**
 * Sends one delivery request. Expected failures are returned, not thrown, so
 * the caller can always record an attempt.
 */
export async function sendDeliveryRequest(
  input: SendDeliveryRequestInput,
): Promise<DeliveryRequestResult> {
  const timeoutMs = input.timeoutMs ?? DELIVERY_REQUEST_TIMEOUT_MS;
  const timestampSeconds =
    input.timestampSeconds ?? Math.floor(Date.now() / 1_000);
  const deadline = Date.now() + timeoutMs;

  let target: Awaited<ReturnType<typeof resolveAndValidateTarget>>;

  try {
    target = await withDeadline(
      resolveAndValidateTarget(input.url, input.ssrf),
      Math.max(0, deadline - Date.now()),
    );
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      // D27/D31: terminal, never retried.
      return {
        kind: "error",
        errorCode: "ssrf_blocked",
        message: "Endpoint URL is not allowed",
      };
    }

    if (error instanceof DnsDeadlineError) {
      // D14: a resolver that misses the shared deadline is retryable.
      return {
        kind: "error",
        errorCode: "network_error",
        message: "DNS resolution timed out",
      };
    }

    if (error instanceof SsrfResolutionError) {
      return {
        kind: "error",
        errorCode: "network_error",
        message: "Could not resolve endpoint hostname",
      };
    }

    return failure(error, timeoutMs, false);
  }

  const remaining = deadline - Date.now();

  if (remaining <= 0) {
    return timeoutResult(timeoutMs);
  }

  const { url } = target;
  const headers = {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(input.payload, "utf8")),
    // D14: keep the original hostname (including brackets and a non-default
    // port) even though the socket connects to a validated IP address.
    Host: url.host,
    ...createWebhookSignatureHeaders({
      secret: input.signingSecret,
      eventId: input.eventId,
      timestampSeconds,
      rawBody: input.payload,
    }),
  };

  const options: PinnedRequestOptions = {
    hostname: target.hostname,
    port: url.port === "" ? undefined : Number(url.port),
    path: `${url.pathname}${url.search}`,
    method: "POST",
    headers,
    // D14: never reuse a pooled socket across resolutions.
    agent: false,
    lookup: createPinnedLookup(target.addresses),
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: 250,
  };

  if (url.protocol === "https:" && !target.isIpLiteral) {
    // D14: TLS SNI stays the original DNS hostname. For an IP literal the
    // property is omitted, so Node sends no SNI and verifies the IP SAN.
    options.servername = target.hostname;
  }

  return new Promise<DeliveryRequestResult>((resolve) => {
    let settled = false;
    let timedOut = false;

    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const timer = setTimeout(() => {
      timedOut = true;
      req.destroy(new Error("Request timed out"));
    }, remaining);

    const finish = (result: DeliveryRequestResult): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const req = request(options, (response) => {
      readResponseBody(response, RESPONSE_BODY_MAX_BYTES).then(
        (responseBody) => {
          finish({
            kind: "response",
            statusCode: response.statusCode ?? 0,
            responseBody,
          });
        },
        (error: unknown) => {
          finish(failure(error, timeoutMs, timedOut));
        },
      );
    });

    req.once("error", (error) => {
      finish(failure(error, timeoutMs, timedOut));
    });

    req.end(input.payload);
  });
}
