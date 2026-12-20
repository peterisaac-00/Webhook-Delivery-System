import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setStoredApiKey } from "../lib/session";
import type { Endpoint } from "../lib/types";
import { EndpointsPage } from "./EndpointsPage";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

function emptyResponse(): Response {
  return {
    ok: true,
    status: 204,
    text: async () => "",
  } as Response;
}

function renderEndpoints(initialEntry = "/endpoints") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <EndpointsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const sampleEndpoints: Endpoint[] = [
  {
    id: "end-11111111-1111-1111-1111-111111111111",
    url: "https://hooks.example.com/orders",
    is_active: true,
    event_types: [
      "order.created",
      "order.paid",
      "order.refunded",
      "order.cancelled",
    ],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "end-22222222-2222-2222-2222-222222222222",
    url: "https://hooks.example.com/empty",
    is_active: false,
    event_types: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EndpointsPage", () => {
  it("renders loading skeletons before API responses resolve", () => {
    setStoredApiKey("whk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    const { container } = renderEndpoints();
    expect(
      screen.getByRole("heading", { name: "Endpoints" }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });

  it("renders empty state and opens create form from ?new=1", async () => {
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

    renderEndpoints("/endpoints?new=1");
    expect(await screen.findByText("No endpoints yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Destination URL")).toBeInTheDocument();
  });

  it("renders list with event-type overflow chips and handles pagination", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (offset === 20) {
        return jsonResponse({
          data: [sampleEndpoints[1]],
          pagination: { limit: 20, offset: 20, total: 21 },
        });
      }
      return jsonResponse({
        data: sampleEndpoints,
        pagination: { limit: 20, offset: 0, total: 21 },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderEndpoints();

    expect(
      await screen.findByText("https://hooks.example.com/orders"),
    ).toBeInTheDocument();
    expect(screen.getByText("order.created")).toBeInTheDocument();
    expect(screen.getByText("order.paid")).toBeInTheDocument();
    expect(screen.getByText("order.refunded")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.queryByText("order.cancelled")).not.toBeInTheDocument();
    expect(screen.getByText("No event types")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/endpoints?limit=20&offset=20",
        expect.anything(),
      );
    });
  });

  it("validates create form client-side and surfaces ssrf_blocked errors", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    let postCalled = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          postCalled++;
          return jsonResponse(
            {
              error: {
                code: "ssrf_blocked",
                message: "URL resolves to a blocked address",
              },
            },
            400,
          );
        }
        return jsonResponse({
          data: [],
          pagination: { limit: 20, offset: 0, total: 0 },
        });
      }),
    );

    renderEndpoints("/endpoints?new=1");
    await screen.findByText("No endpoints yet");

    await user.type(screen.getByLabelText("Destination URL"), "not-a-url");
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));
    expect(screen.getByText("Enter an absolute https URL.")).toBeInTheDocument();
    expect(postCalled).toBe(0);

    const urlInput = screen.getByLabelText("Destination URL");
    await user.clear(urlInput);
    await user.type(urlInput, "https://internal.example.com/hook");
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "URL resolves to a blocked address",
    );
    expect(postCalled).toBe(1);
    expect(urlInput).toHaveAttribute("aria-invalid", "true");
  });

  it("creates an endpoint, shows signing secret once, and drops it on close", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const secret = "whsec_created_secret_value_123456";
    let list: Endpoint[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as {
            url: string;
            event_types: string[];
            is_active: boolean;
          };
          const created: Endpoint = {
            id: "end-new-0001",
            url: body.url,
            event_types: body.event_types,
            is_active: body.is_active,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          list = [created];
          return jsonResponse({ ...created, signing_secret: secret }, 201);
        }
        return jsonResponse({
          data: list,
          pagination: { limit: 20, offset: 0, total: list.length },
        });
      }),
    );

    renderEndpoints();
    await screen.findByText("No endpoints yet");

    await user.click(screen.getAllByRole("button", { name: "New endpoint" })[0]);
    await user.type(
      screen.getByLabelText("Destination URL"),
      "https://hooks.example.com/new",
    );
    await user.type(
      screen.getByLabelText("Event types"),
      " order.created, order.paid, order.created ",
    );
    await user.click(screen.getByRole("button", { name: "Create endpoint" }));

    expect(await screen.findByText("Signing secret created")).toBeInTheDocument();
    expect(screen.getByText(secret)).toBeInTheDocument();
    expect(
      screen.getByText("Copy this now. It is shown once and cannot be retrieved later."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByText(secret)).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText("https://hooks.example.com/new"),
    ).toBeInTheDocument();
  });

  it("edits an endpoint inline and toggles active status with error surfacing", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const items: Endpoint[] = [structuredClone(sampleEndpoints[0])];
    let failToggle = true;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as Partial<Endpoint>;
          if ("is_active" in body && !("url" in body) && failToggle) {
            return jsonResponse(
              { error: { code: "internal_error", message: "Update failed" } },
              500,
            );
          }
          items[0] = { ...items[0], ...body };
          return jsonResponse(items[0]);
        }
        return jsonResponse({
          data: items,
          pagination: { limit: 20, offset: 0, total: items.length },
        });
      }),
    );

    renderEndpoints();
    await screen.findByText("https://hooks.example.com/orders");

    // Failed toggle surfaces ErrorBanner
    const toggle = screen.getByRole("switch", {
      name: "Toggle active status for https://hooks.example.com/orders",
    });
    await user.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("Update failed");

    // Successful toggle
    failToggle = false;
    await user.click(toggle);
    await waitFor(() => {
      expect(screen.getByText("Inactive")).toBeInTheDocument();
    });

    // Inline edit
    await user.click(
      screen.getByRole("button", {
        name: "Edit https://hooks.example.com/orders",
      }),
    );
    expect(screen.getByText("Edit endpoint")).toBeInTheDocument();
    const editUrl = screen.getByLabelText("Destination URL");
    await user.clear(editUrl);
    await user.type(editUrl, "https://hooks.example.com/orders-v2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("https://hooks.example.com/orders-v2"),
    ).toBeInTheDocument();
  });

  it("confirms secret rotation and reveals the new secret once", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    const rotatedSecret = "whsec_rotated_secret_987654";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "POST" && String(input).endsWith("/rotate-secret")) {
          return jsonResponse({
            ...sampleEndpoints[0],
            signing_secret: rotatedSecret,
          });
        }
        return jsonResponse({
          data: [sampleEndpoints[0]],
          pagination: { limit: 20, offset: 0, total: 1 },
        });
      }),
    );

    renderEndpoints();
    await screen.findByText("https://hooks.example.com/orders");

    await user.click(
      screen.getByRole("button", {
        name: "Rotate secret for https://hooks.example.com/orders",
      }),
    );
    expect(screen.getByText("Rotate signing secret?")).toBeInTheDocument();
    expect(
      screen.getByText(/immediately replaces the previous signing secret/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rotate secret" }));
    expect(await screen.findByText("Signing secret rotated")).toBeInTheDocument();
    expect(screen.getByText(rotatedSecret)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByText(rotatedSecret)).not.toBeInTheDocument();
    });
  });

  it("confirms soft delete and steps back a page when removing the last row on page 2", async () => {
    const user = userEvent.setup();
    setStoredApiKey("whk_test");
    let deleted = false;

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === "DELETE") {
          deleted = true;
          return emptyResponse();
        }
        const url = new URL(String(input), "http://localhost");
        const offset = Number(url.searchParams.get("offset") ?? "0");
        if (offset === 20 && !deleted) {
          return jsonResponse({
            data: [sampleEndpoints[1]],
            pagination: { limit: 20, offset: 20, total: 21 },
          });
        }
        return jsonResponse({
          data: [sampleEndpoints[0]],
          pagination: { limit: 20, offset: 0, total: deleted ? 20 : 21 },
        });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    renderEndpoints();
    await screen.findByText("https://hooks.example.com/orders");

    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("https://hooks.example.com/empty");

    await user.click(
      screen.getByRole("button", {
        name: "Delete https://hooks.example.com/empty",
      }),
    );
    const confirmHeading = screen.getByText("Delete endpoint?");
    const dialogBody = confirmHeading.closest<HTMLElement>(".dialog-inner")!;
    expect(
      within(dialogBody).getByText(/Existing events and delivery history are retained/),
    ).toBeInTheDocument();

    await user.click(
      within(dialogBody).getByRole("button", { name: "Delete endpoint" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("https://hooks.example.com/orders"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Showing", { exact: false })).toHaveTextContent(
      "Showing 1–20 of 20",
    );
  });
});
