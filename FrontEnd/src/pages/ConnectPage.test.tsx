import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import { AuthProvider } from "../auth/AuthContext";
import { UNAUTHORIZED_EVENT } from "../lib/api";
import { getStoredApiKey, setStoredApiKey } from "../lib/session";

function jsonResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

function mockFetch(response: Response) {
  const fn = vi.fn(async () => response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

function renderApp(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <App />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("connect flow", () => {
  it("redirects unauthenticated visits to the connect screen", () => {
    renderApp("/");
    expect(
      screen.getByRole("heading", { name: "Connect to your workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("User API key")).toBeInTheDocument();
  });

  it("toggles API key visibility", async () => {
    const user = userEvent.setup();
    renderApp("/connect");
    const input = screen.getByLabelText("User API key");
    expect(input).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Show API key" }));
    expect(input).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Hide API key" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("asks for a key before calling the API", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch(jsonResponse({}));
    renderApp("/connect");

    await user.click(screen.getByRole("button", { name: "Connect" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter your user API key.",
    );
    expect(screen.getByLabelText("User API key")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("User API key")).toHaveAttribute(
      "aria-describedby",
      "connect-api-key-hint connect-error",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid key and keeps the session clean", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch(
      jsonResponse(
        { error: { code: "unauthorized", message: "Invalid API key" } },
        401,
      ),
    );
    renderApp("/connect");

    await user.type(screen.getByLabelText("User API key"), "whk_bad");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not connect");
    expect(alert).toHaveTextContent(
      "That API key was not accepted. Check the key and try again.",
    );
    expect(screen.getByLabelText("User API key")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(getStoredApiKey()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/v1/endpoints?limit=1");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer whk_bad",
    );
  });

  it("explains a 403 rejection from a non-user credential", async () => {
    const user = userEvent.setup();
    mockFetch(
      jsonResponse(
        { error: { code: "forbidden", message: "Bootstrap key required" } },
        403,
      ),
    );
    renderApp("/connect");

    await user.type(screen.getByLabelText("User API key"), "whk_bootstrap");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("cannot open user routes");
    expect(alert).toHaveTextContent("whk_");
    expect(getStoredApiKey()).toBeNull();
  });

  it("validates, stores, and enters the shell at the originally requested route", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch(
      jsonResponse({
        data: [],
        pagination: { limit: 1, offset: 0, total: 0 },
      }),
    );
    renderApp("/deliveries");

    expect(
      screen.getByRole("heading", { name: "Connect to your workspace" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("User API key"), "  whk_good  ");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    expect(
      await screen.findByRole("heading", { name: "Deliveries" }),
    ).toBeInTheDocument();
    expect(getStoredApiKey()).toBe("whk_good");
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Endpoints" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer whk_good",
    );
  });

  it("restores a stored key on load and disconnects back to the connect screen", async () => {
    const user = userEvent.setup();
    mockFetch(
      jsonResponse({
        data: [],
        pagination: { limit: 1, offset: 0, total: 0 },
      }),
    );
    setStoredApiKey("whk_saved");
    renderApp("/");

    expect(
      screen.getByRole("heading", { name: "Overview" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Disconnect key" }),
    );

    expect(
      screen.getByRole("heading", { name: "Connect to your workspace" }),
    ).toBeInTheDocument();
    expect(getStoredApiKey()).toBeNull();
  });

  it("returns to connect when the API reports an unauthorized session", async () => {
    mockFetch(
      jsonResponse({
        data: [],
        pagination: { limit: 20, offset: 0, total: 0 },
      }),
    );
    setStoredApiKey("whk_expired");
    renderApp("/endpoints");
    expect(
      screen.getByRole("heading", { name: "Endpoints" }),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Connect to your workspace" }),
      ).toBeInTheDocument();
    });
    expect(getStoredApiKey()).toBeNull();
  });
});
