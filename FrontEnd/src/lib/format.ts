import type { AttemptClassification, DeliveryStatus } from "./types";

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return dateTimeFormatter.format(date);
}

export function formatRelativeTime(value: string, nowMs = Date.now()): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) {
    return value;
  }

  const diff = nowMs - time;
  if (diff < 0) {
    return formatDateTime(value);
  }

  const seconds = Math.floor(diff / 1000);
  if (seconds < 45) {
    return "just now";
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${Math.max(1, minutes)}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }

  return formatDateTime(value);
}

export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

export const DELIVERY_STATUSES: DeliveryStatus[] = [
  "pending",
  "retrying",
  "success",
  "failed",
];

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: "Pending",
  retrying: "Retrying",
  success: "Success",
  failed: "Failed",
};

export const CLASSIFICATION_LABELS: Record<AttemptClassification, string> = {
  success: "Success",
  retryable: "Retryable",
  terminal: "Terminal",
};

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return (
    value === "pending" ||
    value === "retrying" ||
    value === "success" ||
    value === "failed"
  );
}

export function isInFlight(status: DeliveryStatus | undefined): boolean {
  return status === "pending" || status === "retrying";
}

export function hasInFlightDelivery(
  deliveries: { status: DeliveryStatus }[] | undefined,
): boolean {
  return deliveries?.some((delivery) => isInFlight(delivery.status)) ?? false;
}

export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "null";
  } catch {
    return String(value);
  }
}

export function payloadPreview(value: unknown, maxLength = 80): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    text = String(value);
  }
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1)}…`;
}

export function payloadBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
  } catch {
    return 0;
  }
}

export const MAX_ATTEMPTS = 5;
