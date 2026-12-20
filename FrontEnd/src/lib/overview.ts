import { api } from "./api";
import { hasInFlightDelivery } from "./format";
import type { DeliveryStatus } from "./types";

export const RECENT_DELIVERIES_LIMIT = 7;
export const RECENT_EVENTS_LIMIT = 5;
export const OVERVIEW_STATS_POLL_MS = 5_000;
export const RECENT_DELIVERIES_POLL_MS = 4_000;

export const HEALTH_SEGMENT_ORDER: readonly DeliveryStatus[] = [
  "success",
  "retrying",
  "pending",
  "failed",
];

export const overviewQueryKeys = {
  deliveryStats: ["delivery-stats"] as const,
  recentDeliveries: ["deliveries", "recent"] as const,
  recentEvents: ["events", "recent"] as const,
  endpointsTotal: ["endpoints", "total"] as const,
};

export interface DeliveryStats {
  total: number;
  pending: number;
  retrying: number;
  success: number;
  failed: number;
}

export interface HealthSegment {
  status: DeliveryStatus;
  count: number;
  percent: number;
}

export async function fetchDeliveryStats(): Promise<DeliveryStats> {
  const [all, pending, retrying, success, failed] = await Promise.all([
    api.listDeliveries({ limit: 1 }),
    api.listDeliveries({ status: "pending", limit: 1 }),
    api.listDeliveries({ status: "retrying", limit: 1 }),
    api.listDeliveries({ status: "success", limit: 1 }),
    api.listDeliveries({ status: "failed", limit: 1 }),
  ]);

  return {
    total: all.pagination.total,
    pending: pending.pagination.total,
    retrying: retrying.pagination.total,
    success: success.pagination.total,
    failed: failed.pagination.total,
  };
}

export function hasInFlightStats(stats: DeliveryStats | undefined): boolean {
  return stats !== undefined && (stats.pending > 0 || stats.retrying > 0);
}

export function overviewStatsRefetchInterval(
  stats: DeliveryStats | undefined,
): number | false {
  return hasInFlightStats(stats) ? OVERVIEW_STATS_POLL_MS : false;
}

export function recentDeliveriesRefetchInterval(
  deliveries: { status: DeliveryStatus }[] | undefined,
): number | false {
  return hasInFlightDelivery(deliveries) ? RECENT_DELIVERIES_POLL_MS : false;
}

export function computeHealthSegments(stats: DeliveryStats): HealthSegment[] {
  const sum = stats.pending + stats.retrying + stats.success + stats.failed;
  // Guard against minor drift if a delivery transitions between the five limit=1 queries.
  const denominator = Math.max(stats.total, sum);

  return HEALTH_SEGMENT_ORDER.map((status) => {
    const count = stats[status];
    const percent = denominator > 0 ? (count / denominator) * 100 : 0;
    return { status, count, percent };
  });
}

export function healthSummaryLabel(stats: DeliveryStats): string {
  if (stats.total === 0) {
    return "Delivery health: no deliveries recorded yet";
  }
  return `Delivery health: ${stats.success} success, ${stats.retrying} retrying, ${stats.pending} pending, ${stats.failed} failed out of ${stats.total} total`;
}
