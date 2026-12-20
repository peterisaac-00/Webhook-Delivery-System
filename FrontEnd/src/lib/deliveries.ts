import { hasInFlightDelivery, isInFlight } from "./format";
import type { DeliveryStatus } from "./types";

export const DELIVERY_LIST_POLL_MS = 3_000;
export const DELIVERY_DETAIL_POLL_MS = 2_500;

export function deliveryListPollInterval(
  statusFilter: DeliveryStatus | undefined,
  deliveries: { status: DeliveryStatus }[] | undefined,
): number | false {
  const filterIsInFlight =
    statusFilter === "pending" || statusFilter === "retrying";
  return filterIsInFlight || hasInFlightDelivery(deliveries)
    ? DELIVERY_LIST_POLL_MS
    : false;
}

export function deliveryDetailPollInterval(
  status: DeliveryStatus | undefined,
): number | false {
  return isInFlight(status) ? DELIVERY_DETAIL_POLL_MS : false;
}
