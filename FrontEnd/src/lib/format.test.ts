import { describe, expect, it } from "vitest";

import {
  formatRelativeTime,
  hasInFlightDelivery,
  isDeliveryStatus,
  isInFlight,
  payloadPreview,
  shortId,
} from "./format";

describe("format helpers", () => {
  it("shortens IDs to eight characters", () => {
    expect(shortId("12345678-90ab-cdef-1234-567890abcdef")).toBe("12345678");
    expect(shortId("short")).toBe("short");
  });

  it("formats relative times against a reference clock", () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    expect(formatRelativeTime("2026-01-01T11:59:50.000Z", now)).toBe(
      "just now",
    );
    expect(formatRelativeTime("2026-01-01T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-01-01T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2025-12-29T12:00:00.000Z", now)).toBe("3d ago");
  });

  it("truncates payload previews with an ellipsis", () => {
    expect(payloadPreview({ a: 1 })).toBe('{"a":1}');
    expect(payloadPreview({ message: "x".repeat(20) }, 12)).toHaveLength(12);
    expect(payloadPreview({ message: "x".repeat(20) }, 12)).toMatch(/…$/);
  });

  it("recognizes delivery statuses and in-flight states", () => {
    expect(isDeliveryStatus("failed")).toBe(true);
    expect(isDeliveryStatus("retrying")).toBe(true);
    expect(isDeliveryStatus("unknown")).toBe(false);
    expect(isInFlight("pending")).toBe(true);
    expect(isInFlight("retrying")).toBe(true);
    expect(isInFlight("success")).toBe(false);
    expect(
      hasInFlightDelivery([{ status: "success" }, { status: "pending" }]),
    ).toBe(true);
    expect(hasInFlightDelivery([{ status: "failed" }])).toBe(false);
    expect(hasInFlightDelivery(undefined)).toBe(false);
  });
});
