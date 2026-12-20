import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setStoredApiKey } from "../lib/session";
import { DeliveriesPage } from "./DeliveriesPage";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text } as Response;
}

const delivery = {
  id: "11111111-2222-4333-8444-555555555555",
  event_id: "21111111-2222-4333-8444-555555555555",
  endpoint_id: "31111111-2222-4333-8444-555555555555",
  status: "failed" as const,
  attempt_count: 2,
  created_at: "2026-12-20T12:00:00.000Z",
  updated_at: "2026-12-20T12:05:00.000Z",
};

const eventRecord = {
  id: delivery.event_id,
  type: "order.created",
  payload: { order_id: "ord_1001", total: 42.5 },
  created_at: delivery.created_at,
};

const endpointRecord = {
  id: delivery.endpoint_id,
  url: "https://receiver.example.test/webhooks",
  is_active: true,
  event_types: ["order.created"],
  created_at: delivery.created_at,
  updated_at: delivery.updated_at,
};

const attempt = {
  id: "41111111-2222-4333-8444-555555555555",
  delivery_id: delivery.id,
  attempt_number: 2,
  status_code: 503,
  response_body: "receiver unavailable",
  error: "The receiver returned a retryable response",
  classification: "retryable" as const,
  created_at: delivery.updated_at,
};

function RouteProbe() {
  const location = useLocation();
  return <output data-testid="route-search">{location.search}</output>;
}

function renderDeliveries(initialEntry = "/deliveries") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <RouteProbe />
        <Routes>
          <Route path="/deliveries" element={<DeliveriesPage />} />
          <Route path="/deliveries/:id" element={<DeliveriesPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function paginated(rows: unknown[], total = rows.length, offset = 0) {
  return { data: rows, pagination: { limit: 20, offset, total } };
}

function contextFetch(options: { endpointStatus?: number; deliveryStatus?: number } = {}) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/retry") && init?.method === "POST") {
      return jsonResponse({ delivery_id: "51111111-2222-4333-8444-555555555555" }, 201);
    }
    if (url.includes("/attempts?")) return jsonResponse(paginated([attempt]));
    if (url === `/api/v1/deliveries/${delivery.id}`) {
      return options.deliveryStatus === 404
        ? jsonResponse({ error: { code: "not_found", message: "Delivery not found" } }, 404)
        : jsonResponse(delivery);
    }
    if (url === `/api/v1/events/${delivery.event_id}`) return jsonResponse(eventRecord);
    if (url === `/api/v1/endpoints/${delivery.endpoint_id}`) {
      return options.endpointStatus === 404
        ? jsonResponse({ error: { code: "not_found", message: "Endpoint not found" } }, 404)
        : jsonResponse(endpointRecord);
    }
    return jsonResponse(paginated([delivery]));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DeliveriesPage list", () => {
  it("stores status tabs in the URL, requests the filtered page, and paginates", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      return jsonResponse(paginated(url.searchParams.get("offset") === "20" ? [] : [delivery], 21, Number(url.searchParams.get("offset") ?? 0)));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderDeliveries("/deliveries");

    expect(await screen.findByRole("link", { name: delivery.id.slice(0, 8) })).toHaveAttribute("href", `/deliveries/${delivery.id}`);
    await user.click(screen.getByRole("button", { name: "Failed" }));
    expect(screen.getByTestId("route-search")).toHaveTextContent("?status=failed");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/deliveries?limit=20&offset=0&status=failed",
      expect.anything(),
    ));
    expect(screen.getByText("2 / 5")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/deliveries?limit=20&offset=20&status=failed",
      expect.anything(),
    ));
  });

  it("renders filtered empty, list empty, and API error states", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(paginated([]))));
    const filtered = renderDeliveries("/deliveries?status=failed");
    expect(await screen.findByText("No failed deliveries")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByTestId("route-search")).toHaveTextContent("");
    filtered.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(paginated([]))));
    const empty = renderDeliveries();
    expect(await screen.findByText("No deliveries yet")).toBeInTheDocument();
    empty.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "unavailable", message: "Delivery service unavailable" } }, 503)));
    renderDeliveries();
    expect(await screen.findByText("Could not load deliveries")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Delivery detail", () => {
  it("shows summary, related event/endpoint, and all attempt fields", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal("fetch", contextFetch());
    renderDeliveries(`/deliveries/${delivery.id}`);

    expect(await screen.findByText("Attempt 2")).toBeInTheDocument();
    expect(screen.getByText("Retryable")).toBeInTheDocument();
    expect(screen.getByText("HTTP 503")).toBeInTheDocument();
    expect(screen.getByText("receiver unavailable")).toBeInTheDocument();
    expect(screen.getByText("The receiver returned a retryable response")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "order.created" })).toHaveAttribute("href", `/events/${eventRecord.id}`);
    expect(screen.getByText(endpointRecord.url)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry delivery" })).toBeInTheDocument();
    expect(document.querySelector(".json-block")).toHaveTextContent('"order_id": "ord_1001"');
  });

  it("renders the no-response state and an explicitly empty response body", async () => {
    setStoredApiKey("whk_test");
    const regularFetch = contextFetch();
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("/attempts?")) {
        return jsonResponse(paginated([{ ...attempt, status_code: null, response_body: "", error: null, classification: "terminal" }]));
      }
      return regularFetch(input, init);
    }));
    renderDeliveries(`/deliveries/${delivery.id}`);

    expect(await screen.findByText("No HTTP response")).toBeInTheDocument();
    expect(screen.getByText("(empty)")).toBeInTheDocument();
    expect(screen.queryByText("The receiver returned a retryable response")).not.toBeInTheDocument();
  });

  it("shows a calm message for a soft-deleted endpoint and a 404 for a missing delivery", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal("fetch", contextFetch({ endpointStatus: 404 }));
    const endpointUnavailable = renderDeliveries(`/deliveries/${delivery.id}`);
    expect(await screen.findByText("Endpoint unavailable")).toBeInTheDocument();
    expect(screen.getByText(/Delivery history is retained/)).toBeInTheDocument();
    endpointUnavailable.unmount();

    vi.stubGlobal("fetch", contextFetch({ deliveryStatus: 404 }));
    renderDeliveries(`/deliveries/${delivery.id}`);
    expect(await screen.findByText("This delivery is unavailable")).toBeInTheDocument();
  });

  it("creates a separate delivery on retry and preserves a conflict error", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const fetchMock = contextFetch();
    vi.stubGlobal("fetch", fetchMock);
    const successful = renderDeliveries(`/deliveries/${delivery.id}`);

    await user.click(await screen.findByRole("button", { name: "Retry delivery" }));
    expect(await screen.findByText("Retry created")).toBeInTheDocument();
    expect(screen.getByText(/original delivery remains failed/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open new delivery/ })).toHaveAttribute("href", "/deliveries/51111111-2222-4333-8444-555555555555");
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/deliveries/${delivery.id}/retry`, expect.objectContaining({ method: "POST" }));
    successful.unmount();

    const conflictFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/retry") && init?.method === "POST") {
        return jsonResponse({ error: { code: "conflict", message: "Only failed deliveries can be retried" } }, 409);
      }
      return contextFetch()(input, init);
    });
    vi.stubGlobal("fetch", conflictFetch);
    renderDeliveries(`/deliveries/${delivery.id}`);
    await user.click(await screen.findByRole("button", { name: "Retry delivery" }));
    expect(await screen.findByText("Could not retry delivery")).toBeInTheDocument();
    expect(await screen.findByText("Only failed deliveries can be retried")).toBeInTheDocument();
  });

  it("does not expose retry for terminal successful deliveries", async () => {
    setStoredApiKey("whk_test");
    const successfulDelivery = { ...delivery, status: "success" as const };
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("/attempts?")) return jsonResponse(paginated([attempt]));
      if (String(input) === `/api/v1/deliveries/${delivery.id}`) return jsonResponse(successfulDelivery);
      if (String(input) === `/api/v1/events/${delivery.event_id}`) return jsonResponse(eventRecord);
      if (String(input) === `/api/v1/endpoints/${delivery.endpoint_id}`) return jsonResponse(endpointRecord);
      return jsonResponse(paginated([]));
    }));
    renderDeliveries(`/deliveries/${delivery.id}`);
    await screen.findByRole("heading", { name: "Attempts" });
    expect(screen.queryByRole("button", { name: "Retry delivery" })).not.toBeInTheDocument();
  });
});
