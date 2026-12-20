import { describe, expect, it } from "vitest";

import {
  MAX_EVENT_TYPE_LENGTH,
  MAX_EVENT_TYPES,
  parseEventPayloadInput,
  parseEventTypesInput,
  validateEndpointUrl,
  validateEventType,
} from "./validation";

describe("parseEventTypesInput", () => {
  it("splits on commas and newlines, trims, and de-duplicates in order", () => {
    const result = parseEventTypesInput(
      " order.created, invoice.paid\norder.created\n\n  payment.failed ",
    );
    expect(result.eventTypes).toEqual([
      "order.created",
      "invoice.paid",
      "payment.failed",
    ]);
    expect(result.errors).toEqual([]);
  });

  it("treats an empty string as subscribing to nothing", () => {
    expect(parseEventTypesInput(" , \n ")).toEqual({
      eventTypes: [],
      errors: [],
    });
  });

  it("rejects more than 50 event types", () => {
    const raw = Array.from(
      { length: MAX_EVENT_TYPES + 1 },
      (_, index) => `event.${index}`,
    ).join(",");
    const result = parseEventTypesInput(raw);
    expect(result.eventTypes).toHaveLength(MAX_EVENT_TYPES + 1);
    expect(result.errors).toContain("Use at most 50 event types.");
  });

  it("rejects event types longer than 100 characters", () => {
    const result = parseEventTypesInput("a".repeat(MAX_EVENT_TYPE_LENGTH + 1));
    expect(result.errors).toContain(
      "Each event type must be at most 100 characters.",
    );
  });
});

describe("parseEventPayloadInput", () => {
  it("accepts JSON objects and arrays", () => {
    expect(parseEventPayloadInput('{"order_id":"ord_1001"}')).toEqual({
      ok: true,
      payload: { order_id: "ord_1001" },
    });
    expect(parseEventPayloadInput("[1, 2, 3]")).toEqual({
      ok: true,
      payload: [1, 2, 3],
    });
  });

  it("rejects an empty payload", () => {
    expect(parseEventPayloadInput("   ")).toEqual({
      ok: false,
      error: "Enter a JSON payload.",
    });
  });

  it("rejects invalid JSON", () => {
    expect(parseEventPayloadInput("{not json}")).toEqual({
      ok: false,
      error: "Payload must be valid JSON.",
    });
  });

  it("rejects scalar and null JSON values", () => {
    for (const raw of ['"text"', "42", "true", "null"]) {
      expect(parseEventPayloadInput(raw)).toEqual({
        ok: false,
        error: "Payload must be a JSON object or array.",
      });
    }
  });

  it("rejects payloads over 1 MiB", () => {
    const raw = JSON.stringify({ data: "a".repeat(1_048_576) });
    expect(parseEventPayloadInput(raw)).toEqual({
      ok: false,
      error: "Payload must be 1 MiB or smaller.",
    });
  });
});

describe("validateEventType", () => {
  it("requires a non-empty trimmed type", () => {
    expect(validateEventType("")).toBe("Event type is required.");
    expect(validateEventType("   ")).toBe("Event type is required.");
  });

  it("enforces the 100-character limit", () => {
    expect(validateEventType("a".repeat(MAX_EVENT_TYPE_LENGTH))).toBeNull();
    expect(validateEventType("a".repeat(MAX_EVENT_TYPE_LENGTH + 1))).toBe(
      "Event type must be 100 characters or fewer.",
    );
  });
});

describe("validateEndpointUrl", () => {
  it("accepts absolute http and https URLs", () => {
    expect(validateEndpointUrl("https://example.com/webhooks")).toBeNull();
    expect(validateEndpointUrl("  http://example.com/hook  ")).toBeNull();
  });

  it("rejects empty values", () => {
    expect(validateEndpointUrl("  ")).toBe("URL is required.");
  });

  it("rejects relative or malformed URLs", () => {
    expect(validateEndpointUrl("/webhooks")).toBe(
      "Enter an absolute https URL.",
    );
    expect(validateEndpointUrl("not a url")).toBe(
      "Enter an absolute https URL.",
    );
  });

  it("rejects non-http protocols", () => {
    expect(validateEndpointUrl("ftp://example.com/hook")).toBe(
      "URL must use http or https.",
    );
    expect(validateEndpointUrl("javascript:alert(1)")).toBe(
      "URL must use http or https.",
    );
  });

  it("rejects embedded credentials and fragments", () => {
    expect(validateEndpointUrl("https://user:pass@example.com/hook")).toBe(
      "URL must not include embedded credentials.",
    );
    expect(validateEndpointUrl("https://example.com/hook#frag")).toBe(
      "URL must not include a fragment.",
    );
  });

  it("rejects URLs longer than 2048 characters", () => {
    const longUrl = `https://example.com/${"a".repeat(2_050)}`;
    expect(validateEndpointUrl(longUrl)).toBe(
      "URL must be 2048 characters or fewer.",
    );
  });
});
