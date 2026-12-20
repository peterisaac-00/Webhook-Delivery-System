import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setStoredApiKey } from "../lib/session";
import { OverviewPage } from "./OverviewPage";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

function renderOverview() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/"]}>
        <OverviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const sampleDeliveries = [
  {
    id: "del-11111111-2222-3333-4444-555555555555",
    event_id: "evt-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    endpoint_id: "end-11111111-0000-0000-0000-000000000000",
    status: "retrying",
    attempt_count: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "del-99999999-2222-3333-4444-555555555555",
    event_id: "evt-bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee",
    endpoint_id: "end-11111111-0000-0000-0000-000000000000",
    status: "success",
    attempt_count: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const sampleEvents = [
  {
    id: "evt-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    type: "order.created",
    payload: { order_id: "ord_123", total: 4900 },
    created_at: new Date().toISOString(),
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("OverviewPage", () => {
  it("renders loading skeletons before API responses resolve", () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    const { container } = renderOverview();

    expect(
      screen.getByRole("heading", { name: "Overview" }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByText("No deliveries yet")).not.toBeInTheDocument();
  });

  it("renders empty states and zero totals for a fresh workspace", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input), "http://localhost");
        const limit = Number(url.searchParams.get("limit") ?? "20");
        return jsonResponse({
          data: [],
          pagination: { limit, offset: 0, total: 0 },
        });
      }),
    );

    renderOverview();

    expect(await screen.findByText("No deliveries yet")).toBeInTheDocument();
    expect(await screen.findByText("No events yet")).toBeInTheDocument();
    expect(
      await screen.findByText(/No deliveries recorded yet\./),
    ).toBeInTheDocument();

    const workspacePanel = screen
      .getByRole("heading", { name: "Workspace" })
      .closest("section");
    expect(workspacePanel).not.toBeNull();
    expect(within(workspacePanel!).getByText("Endpoints")).toBeInTheDocument();
    expect(within(workspacePanel!).getByText("Events")).toBeInTheDocument();
    expect(within(workspacePanel!).getByText("Deliveries")).toBeInTheDocument();
    expect(
      within(workspacePanel!).getByText("Counts come from API pagination totals."),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "New endpoint" }),
    ).toHaveAttribute("href", "/endpoints?new=1");
    expect(
      screen.getAllByRole("link", { name: "Send event" })[0],
    ).toHaveAttribute("href", "/events?new=1");
  });

  it("renders real delivery health, workspace totals, recent deliveries, and events", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input), "http://localhost");
        const path = url.pathname;
        const limit = Number(url.searchParams.get("limit") ?? "20");
        const status = url.searchParams.get("status");

        if (path === "/api/v1/endpoints") {
          return jsonResponse({
            data: [],
            pagination: { limit, offset: 0, total: 3 },
          });
        }
        if (path === "/api/v1/events") {
          return jsonResponse({
            data: sampleEvents,
            pagination: { limit, offset: 0, total: 12 },
          });
        }
        if (path === "/api/v1/deliveries") {
          if (limit === 7) {
            return jsonResponse({
              data: sampleDeliveries,
              pagination: { limit: 7, offset: 0, total: 10 },
            });
          }
          const byStatus: Record<string, number> = {
            pending: 1,
            retrying: 2,
            success: 6,
            failed: 1,
          };
          return jsonResponse({
            data: [],
            pagination: {
              limit: 1,
              offset: 0,
              total: status === null ? 10 : (byStatus[status] ?? 0),
            },
          });
        }
        return jsonResponse({ error: { code: "not_found", message: "Not found" } }, 404);
      }),
    );

    renderOverview();

    // Recent deliveries panel
    expect(await screen.findByRole("link", { name: "del-1111" })).toHaveAttribute(
      "href",
      "/deliveries/del-11111111-2222-3333-4444-555555555555",
    );
    expect(screen.getByText("2 / 5")).toBeInTheDocument();
    expect(screen.getByText("1 / 5")).toBeInTheDocument();
    expect(
      screen.getByText("Auto-refreshing every 4s while deliveries are in flight."),
    ).toBeInTheDocument();

    // Recent events panel
    expect(await screen.findByRole("link", { name: "order.created" })).toHaveAttribute(
      "href",
      "/events/evt-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    );
    expect(
      screen.getByText('{"order_id":"ord_123","total":4900}'),
    ).toBeInTheDocument();

    // Delivery health panel
    const healthPanel = screen
      .getByRole("heading", { name: "Delivery health" })
      .closest("section")!;
    expect(
      within(healthPanel).getByRole("img", {
        name: "Delivery health: 6 success, 2 retrying, 1 pending, 1 failed out of 10 total",
      }),
    ).toBeInTheDocument();
    expect(
      within(healthPanel).getByRole("link", { name: /Success.*60%.*6/ }),
    ).toHaveAttribute("href", "/deliveries?status=success");
    expect(
      within(healthPanel).getByRole("link", { name: /Failed.*10%.*1/ }),
    ).toHaveAttribute("href", "/deliveries?status=failed");
    expect(
      within(healthPanel).getByText("Auto-refreshing every 5s while in flight."),
    ).toBeInTheDocument();

    // Workspace totals panel
    const workspacePanel = screen
      .getByRole("heading", { name: "Workspace" })
      .closest("section")!;
    expect(within(workspacePanel).getByText("3")).toBeInTheDocument();
    expect(within(workspacePanel).getByText("12")).toBeInTheDocument();
    expect(within(workspacePanel).getByText("10")).toBeInTheDocument();
  });

  it("shows error banners per panel and recovers when retrying", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    let failEvents = true;
    let failEndpoints = true;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input), "http://localhost");
        const path = url.pathname;
        const limit = Number(url.searchParams.get("limit") ?? "20");

        if (path === "/api/v1/events" && failEvents) {
          return jsonResponse(
            { error: { code: "internal_error", message: "Events unavailable" } },
            500,
          );
        }
        if (path === "/api/v1/endpoints" && failEndpoints) {
          return jsonResponse(
            { error: { code: "internal_error", message: "Endpoints unavailable" } },
            500,
          );
        }
        return jsonResponse({
          data: path === "/api/v1/events" ? sampleEvents : [],
          pagination: {
            limit,
            offset: 0,
            total: path === "/api/v1/endpoints" ? 4 : path === "/api/v1/events" ? 1 : 0,
          },
        });
      }),
    );

    renderOverview();

    expect(
      await screen.findByText("Could not load recent events"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Could not load endpoint total"),
    ).toBeInTheDocument();
    // Deliveries still rendered cleanly despite sibling errors.
    expect(await screen.findByText("No deliveries yet")).toBeInTheDocument();

    failEvents = false;
    failEndpoints = false;

    const eventsSection = screen
      .getByRole("heading", { name: "Recent events" })
      .closest("section")!;
    await user.click(within(eventsSection).getByRole("button", { name: "Try again" }));

    const workspaceSection = screen
      .getByRole("heading", { name: "Workspace" })
      .closest("section")!;
    await user.click(within(workspaceSection).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "order.created" })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(workspaceSection).getByText("4")).toBeInTheDocument();
    });
  });

  it("uses terminal descriptions when no deliveries are in flight", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input), "http://localhost");
        const path = url.pathname;
        const limit = Number(url.searchParams.get("limit") ?? "20");
        const status = url.searchParams.get("status");

        if (path === "/api/v1/deliveries" && limit === 7) {
          return jsonResponse({
            data: [sampleDeliveries[1]],
            pagination: { limit: 7, offset: 0, total: 1 },
          });
        }
        if (path === "/api/v1/deliveries") {
          const total = status === null || status === "success" ? 1 : 0;
          return jsonResponse({
            data: [],
            pagination: { limit: 1, offset: 0, total },
          });
        }
        return jsonResponse({
          data: [],
          pagination: { limit, offset: 0, total: 0 },
        });
      }),
    );

    renderOverview();

    expect(
      await screen.findByText("Latest 7 deliveries across your endpoints."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Deliveries grouped by current status."),
    ).toBeInTheDocument();
  });
});
