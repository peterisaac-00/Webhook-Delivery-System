import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeHealthSegments,
  fetchDeliveryStats,
  hasInFlightStats,
  healthSummaryLabel,
  OVERVIEW_STATS_POLL_MS,
  overviewStatsRefetchInterval,
  RECENT_DELIVERIES_POLL_MS,
  recentDeliveriesRefetchInterval,
} from "./overview";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("overview data helpers", () => {
  it("fetches all and four status totals with five limit=1 delivery calls", async () => {
    const totals: Record<string, number> = {
      all: 14,
      pending: 2,
      retrying: 1,
      success: 8,
      failed: 3,
    };
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      const status = url.searchParams.get("status") ?? "all";
      return jsonResponse({
        data: [],
        pagination: { limit: 1, offset: 0, total: totals[status] ?? 0 },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const stats = await fetchDeliveryStats();

    expect(stats).toEqual({
      total: 14,
      pending: 2,
      retrying: 1,
      success: 8,
      failed: 3,
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).toEqual([
      "/api/v1/deliveries?limit=1",
      "/api/v1/deliveries?limit=1&status=pending",
      "/api/v1/deliveries?limit=1&status=retrying",
      "/api/v1/deliveries?limit=1&status=success",
      "/api/v1/deliveries?limit=1&status=failed",
    ]);
  });

  it("polls stats only while pending or retrying deliveries exist", () => {
    expect(hasInFlightStats(undefined)).toBe(false);
    expect(overviewStatsRefetchInterval(undefined)).toBe(false);

    expect(
      overviewStatsRefetchInterval({
        total: 5,
        pending: 0,
        retrying: 0,
        success: 4,
        failed: 1,
      }),
    ).toBe(false);

    expect(
      overviewStatsRefetchInterval({
        total: 5,
        pending: 1,
        retrying: 0,
        success: 3,
        failed: 1,
      }),
    ).toBe(OVERVIEW_STATS_POLL_MS);

    expect(
      overviewStatsRefetchInterval({
        total: 5,
        pending: 0,
        retrying: 2,
        success: 3,
        failed: 0,
      }),
    ).toBe(OVERVIEW_STATS_POLL_MS);
  });

  it("polls recent deliveries only while any fetched row is in flight", () => {
    expect(recentDeliveriesRefetchInterval(undefined)).toBe(false);
    expect(recentDeliveriesRefetchInterval([])).toBe(false);
    expect(
      recentDeliveriesRefetchInterval([
        { status: "success" },
        { status: "failed" },
      ]),
    ).toBe(false);
    expect(
      recentDeliveriesRefetchInterval([
        { status: "success" },
        { status: "retrying" },
      ]),
    ).toBe(RECENT_DELIVERIES_POLL_MS);
    expect(recentDeliveriesRefetchInterval([{ status: "pending" }])).toBe(
      RECENT_DELIVERIES_POLL_MS,
    );
  });

  it("computes health segments cleanly for zero, normal, and drifting totals", () => {
    const empty = computeHealthSegments({
      total: 0,
      pending: 0,
      retrying: 0,
      success: 0,
      failed: 0,
    });
    expect(empty.every((segment) => segment.count === 0 && segment.percent === 0)).toBe(
      true,
    );
    expect(
      healthSummaryLabel({
        total: 0,
        pending: 0,
        retrying: 0,
        success: 0,
        failed: 0,
      }),
    ).toBe("Delivery health: no deliveries recorded yet");

    const normal = computeHealthSegments({
      total: 10,
      pending: 2,
      retrying: 1,
      success: 5,
      failed: 2,
    });
    expect(normal.map((segment) => segment.status)).toEqual([
      "success",
      "retrying",
      "pending",
      "failed",
    ]);
    expect(normal.map((segment) => segment.percent)).toEqual([50, 10, 20, 20]);

    // Guard against concurrent status transitions causing sum > total.
    const drifting = computeHealthSegments({
      total: 4,
      pending: 1,
      retrying: 1,
      success: 2,
      failed: 1,
    });
    const percentSum = drifting.reduce((acc, s) => acc + s.percent, 0);
    expect(percentSum).toBeCloseTo(100, 5);
  });
});
