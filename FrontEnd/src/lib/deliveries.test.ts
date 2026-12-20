import { describe, expect, it } from "vitest";

import {
  deliveryDetailPollInterval,
  deliveryListPollInterval,
  DELIVERY_DETAIL_POLL_MS,
  DELIVERY_LIST_POLL_MS,
} from "./deliveries";

describe("delivery polling intervals", () => {
  it("polls the list for pending/retrying filters and any live row", () => {
    expect(deliveryListPollInterval("pending", [])).toBe(DELIVERY_LIST_POLL_MS);
    expect(deliveryListPollInterval("retrying", [])).toBe(DELIVERY_LIST_POLL_MS);
    expect(
      deliveryListPollInterval("success", [{ status: "retrying" }]),
    ).toBe(DELIVERY_LIST_POLL_MS);
    expect(
      deliveryListPollInterval("failed", [{ status: "pending" }]),
    ).toBe(DELIVERY_LIST_POLL_MS);
  });

  it("stops list polling when the filter and rows are terminal", () => {
    expect(
      deliveryListPollInterval("success", [{ status: "success" }]),
    ).toBe(false);
    expect(deliveryListPollInterval(undefined, [])).toBe(false);
    expect(deliveryListPollInterval(undefined, undefined)).toBe(false);
  });

  it("polls delivery details only while the delivery is in flight", () => {
    expect(deliveryDetailPollInterval("pending")).toBe(DELIVERY_DETAIL_POLL_MS);
    expect(deliveryDetailPollInterval("retrying")).toBe(DELIVERY_DETAIL_POLL_MS);
    expect(deliveryDetailPollInterval("failed")).toBe(false);
    expect(deliveryDetailPollInterval("success")).toBe(false);
    expect(deliveryDetailPollInterval(undefined)).toBe(false);
  });
});
