export const MAX_EVENT_TYPES = 50;
export const MAX_EVENT_TYPE_LENGTH = 100;
export const MAX_URL_LENGTH = 2_048;
export const MAX_REQUEST_BODY_BYTES = 1_048_576;

export interface ParsedEventTypes {
  eventTypes: string[];
  errors: string[];
}

/**
 * Comma- or newline-separated event types, trimmed and de-duplicated in
 * first-seen order, matching the backend's normalization (D29).
 */
export function parseEventTypesInput(raw: string): ParsedEventTypes {
  const tokens = raw
    .split(/[,\n]/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const seen = new Set<string>();
  const eventTypes: string[] = [];
  for (const token of tokens) {
    if (!seen.has(token)) {
      seen.add(token);
      eventTypes.push(token);
    }
  }

  const errors: string[] = [];
  if (eventTypes.length > MAX_EVENT_TYPES) {
    errors.push(`Use at most ${MAX_EVENT_TYPES} event types.`);
  }
  if (eventTypes.some((type) => type.length > MAX_EVENT_TYPE_LENGTH)) {
    errors.push(
      `Each event type must be at most ${MAX_EVENT_TYPE_LENGTH} characters.`,
    );
  }

  return { eventTypes, errors };
}

export function formatEventTypesInput(eventTypes: string[]): string {
  return eventTypes.join(", ");
}

export type ParsePayloadResult =
  | { ok: true; payload: unknown }
  | { ok: false; error: string };

export function parseEventPayloadInput(raw: string): ParsePayloadResult {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, error: "Enter a JSON payload." };
  }

  if (new TextEncoder().encode(trimmed).length > MAX_REQUEST_BODY_BYTES) {
    return { ok: false, error: "Payload must be 1 MiB or smaller." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return { ok: false, error: "Payload must be valid JSON." };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: "Payload must be a JSON object or array." };
  }

  return { ok: true, payload: parsed };
}

export function validateEventType(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "Event type is required.";
  }
  if (trimmed.length > MAX_EVENT_TYPE_LENGTH) {
    return `Event type must be ${MAX_EVENT_TYPE_LENGTH} characters or fewer.`;
  }
  return null;
}

/** Mirrors the backend's URL shape rules; transport/SSRF checks stay server-side. */
export function validateEndpointUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "URL is required.";
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return `URL must be ${MAX_URL_LENGTH} characters or fewer.`;
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "Enter an absolute https URL.";
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "URL must use http or https.";
  }
  if (url.hostname === "") {
    return "URL must include a hostname.";
  }
  if (url.username !== "" || url.password !== "") {
    return "URL must not include embedded credentials.";
  }
  if (url.hash !== "") {
    return "URL must not include a fragment.";
  }
  return null;
}

export const SAMPLE_EVENT_TYPE = "order.created";
export const SAMPLE_EVENT_PAYLOAD = `{
  "order_id": "ord_1001",
  "total": 42.5,
  "currency": "USD"
}`;
