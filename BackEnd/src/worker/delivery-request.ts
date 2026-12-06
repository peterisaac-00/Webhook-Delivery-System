/**
 * Delivery HTTP contract from D25:
 *   - POST with Content-Type: application/json
 *   - body is the event's stored `raw_payload` (byte-exact, never re-serialized)
 *   - X-Webhook-Event-Id identifies the event to the receiver
 *   - redirects are not followed
 *   - a 4,096-byte response body cap is enforced while reading
 *
 * Signing headers (X-Webhook-Timestamp, X-Webhook-Signature) are intentionally
 * absent until M3.1; the worker decrypts and signs secrets in that milestone.
 */
export const DELIVERY_REQUEST_TIMEOUT_MS = 10_000;
export const RESPONSE_BODY_MAX_BYTES = 4_096;

export interface SendDeliveryRequestInput {
  url: string;
  eventId: string;
  /** Exact event `raw_payload` text stored at ingestion. */
  payload: string;
  /** Override for tests; production always uses the 10-second default. */
  timeoutMs?: number;
}

export type DeliveryRequestResult =
  | {
      kind: "response";
      statusCode: number;
      responseBody: string;
    }
  | {
      kind: "error";
      errorCode: "timeout" | "network_error";
      message: string;
    };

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

function failure(error: unknown, timeoutMs: number): DeliveryRequestResult {
  if (isTimeoutError(error)) {
    return {
      kind: "error",
      errorCode: "timeout",
      message: `Request timed out after ${timeoutMs} ms`,
    };
  }

  return {
    kind: "error",
    errorCode: "network_error",
    message: objectMessage(error) ?? "Unknown network error",
  };
}

/**
 * Reads at most `maxBytes` from the response stream, then cancels the rest so
 * an oversized body is never fully buffered (D25/D34).
 */
async function readResponseBody(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      if (value === undefined || value.length === 0) {
        continue;
      }

      const take = Math.min(value.length, maxBytes - total);
      chunks.push(value.subarray(0, take));
      total += take;
    }
  } finally {
    if (total >= maxBytes) {
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }

  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Sends one delivery request. Expected network failures are returned, not
 * thrown, so the caller can always record an attempt.
 */
export async function sendDeliveryRequest(
  input: SendDeliveryRequestInput,
): Promise<DeliveryRequestResult> {
  const timeoutMs = input.timeoutMs ?? DELIVERY_REQUEST_TIMEOUT_MS;

  let response: Response;

  try {
    response = await fetch(input.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Event-Id": input.eventId,
      },
      body: input.payload,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return failure(error, timeoutMs);
  }

  try {
    const responseBody = await readResponseBody(response, RESPONSE_BODY_MAX_BYTES);

    return {
      kind: "response",
      statusCode: response.status,
      responseBody,
    };
  } catch (error) {
    return failure(error, timeoutMs);
  }
}
