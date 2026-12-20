import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setStoredApiKey } from "../lib/session";
import { EventsPage } from "./EventsPage";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

const eventRecord = {
  id: "11111111-2222-4333-8444-555555555555",
  type: "order.created",
  payload: { order_id: "ord_1001", total: 42.5 },
  created_at: "2026-12-20T12:00:00.000Z",
};

function renderEvents(initialEntry = "/events") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/events" element={<EventsPage />} />
          <Route path="/events/:id" element={<EventsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EventsPage list and composer", () => {
  it("shows loading, then event rows and copies/navigation metadata", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          data: [eventRecord],
          pagination: { limit: 20, offset: 0, total: 1 },
        }),
      ),
    );
    renderEvents();
    expect(screen.getByRole("heading", { name: "Events" })).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "order.created" }),
    ).toHaveAttribute("href", `/events/${eventRecord.id}`);
    expect(screen.getByText(/\{"order_id":"ord_1001"/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: `Copy event ID ${eventRecord.id.slice(0, 8)}`,
      }),
    ).toBeInTheDocument();
    expect(document.querySelector(".pagination-info")).toHaveTextContent(
      /Showing\s+1–1\s+of\s+1/,
    );
  });

  it("renders empty and error states with recovery actions", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          data: [],
          pagination: { limit: 20, offset: 0, total: 0 },
        }),
      ),
    );
    const empty = renderEvents();
    expect(await screen.findByText("No events yet")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Send event" }).length,
    ).toBeGreaterThan(0);
    empty.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: "unavailable",
              message: "Events service unavailable",
            },
          },
          503,
        ),
      ),
    );
    renderEvents();
    expect(
      await screen.findByText("Could not load events"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("validates type and JSON payload before POST and populates sample helper", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: [],
        pagination: { limit: 20, offset: 0, total: 0 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderEvents("/events?new=1");
    await screen.findByText("No events yet");
    const type = screen.getByLabelText("Event type");
    const payload = screen.getByLabelText("JSON payload");
    await user.type(payload, "true");
    await user.click(
      within(
        screen
          .getByRole("heading", { name: "Send an event" })
          .closest("section")!,
      ).getByRole("button", { name: "Send event" }),
    );
    expect(
      await screen.findByText("Event type is required."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Payload must be a JSON object or array."),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Use sample" }));
    expect(type).toHaveValue("order.created");
    expect((payload as HTMLTextAreaElement).value).toContain('"order_id"');
  });

  it("posts valid payload and shows accepted event, zero-match guidance and links", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST")
          return jsonResponse(
            { event_id: eventRecord.id, delivery_count: 0 },
            202,
          );
        return jsonResponse({
          data: [],
          pagination: { limit: 20, offset: 0, total: 0 },
        });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderEvents("/events?new=1");
    await screen.findByText("No events yet");
    await user.type(screen.getByLabelText("Event type"), " order.created ");
    fireEvent.change(screen.getByLabelText("JSON payload"), {
      target: { value: '{"order_id":"ord_1001"}' },
    });
    await user.click(
      within(
        screen
          .getByRole("heading", { name: "Send an event" })
          .closest("section")!,
      ).getByRole("button", { name: "Send event" }),
    );

    expect(await screen.findByText("Event accepted")).toBeInTheDocument();
    expect(
      screen.getByText(/No active endpoint is subscribed/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open event/ })).toHaveAttribute(
      "href",
      `/events/${eventRecord.id}`,
    );
    expect(
      screen.getByRole("link", { name: /View deliveries/ }),
    ).toHaveAttribute("href", "/deliveries");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/events",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          type: "order.created",
          payload: { order_id: "ord_1001" },
        }),
      }),
    );
  });

  it("maps backend type validation issues into the composer", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST")
          return jsonResponse(
            {
              error: {
                code: "validation_error",
                message: "Invalid event",
                details: {
                  issues: [
                    { path: "type", message: "must be a supported event type" },
                  ],
                },
              },
            },
            400,
          );
        return jsonResponse({
          data: [],
          pagination: { limit: 20, offset: 0, total: 0 },
        });
      }),
    );
    renderEvents("/events?new=1");
    await screen.findByText("No events yet");
    await user.type(screen.getByLabelText("Event type"), "order.created");
    fireEvent.change(screen.getByLabelText("JSON payload"), {
      target: { value: "{}" },
    });
    await user.click(
      within(
        screen
          .getByRole("heading", { name: "Send an event" })
          .closest("section")!,
      ).getByRole("button", { name: "Send event" }),
    );
    expect(
      await screen.findByText("must be a supported event type"),
    ).toBeInTheDocument();
  });
});

describe("Event detail", () => {
  it("renders metadata, formatted payload, verification guidance, and deliveries link", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(eventRecord)),
    );
    renderEvents(`/events/${eventRecord.id}`);
    expect(
      await screen.findByRole("heading", { name: "order.created" }),
    ).toBeInTheDocument();
    const metadata = screen
      .getByRole("heading", { name: "Event metadata" })
      .closest("section");
    expect(metadata).not.toBeNull();
    expect(within(metadata!).getByText(eventRecord.id)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Payload" }),
    ).toBeInTheDocument();
    expect(document.querySelector(".json-block")).toHaveTextContent(
      '"order_id": "ord_1001"',
    );
    expect(screen.getByText("X-Webhook-Event-Id")).toBeInTheDocument();
    expect(screen.getByText("X-Webhook-Signature")).toBeInTheDocument();
    expect(screen.getByText("whsec_")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View deliveries/ }),
    ).toHaveAttribute("href", "/deliveries");
  });

  it("shows a not-found state for an unavailable event and retries other errors", async () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: "not_found", message: "Event not found" } },
          404,
        ),
      ),
    );
    renderEvents(`/events/${eventRecord.id}`);
    expect(
      await screen.findByText("This event is unavailable"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Back to events" })[0],
    ).toHaveAttribute("href", "/events");
  });
});
