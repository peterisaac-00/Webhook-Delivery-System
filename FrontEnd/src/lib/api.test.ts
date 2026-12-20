import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  UNAUTHORIZED_EVENT,
  api,
  describeError,
  fieldIssue,
} from "./api";
import { clearStoredApiKey, setStoredApiKey } from "./session";

function stubResponse(body: unknown, status = 200): Response {
  const text = body === undefined ? "" : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as Response;
}

function mockFetch(response: Response | (() => Promise<Response>)) {
  const fn = vi.fn(
    typeof response === "function" ? response : async () => response,
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearStoredApiKey();
});

describe("api client", () => {
  it("sends the stored key as a bearer token and parses list envelopes", async () => {
    setStoredApiKey("whk_stored");
    const fetchMock = mockFetch(
      stubResponse({
        data: [],
        pagination: { limit: 1, offset: 0, total: 0 },
      }),
    );

    const result = await api.listEndpoints({ limit: 1 });

    expect(result.pagination).toEqual({ limit: 1, offset: 0, total: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/endpoints?limit=1");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer whk_stored",
    );
  });

  it("uses an explicit key for connect validation and suppresses the global 401 handler", async () => {
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);
    const fetchMock = mockFetch(
      stubResponse(
        { error: { code: "unauthorized", message: "Invalid API key" } },
        401,
      ),
    );

    await expect(
      api.listEndpoints({ limit: 1 }, "whk_candidate"),
    ).rejects.toMatchObject({ status: 401, code: "unauthorized" });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer whk_candidate",
    );
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(UNAUTHORIZED_EVENT, listener);
  });

  it("dispatches the unauthorized event on a stored-key 401", async () => {
    setStoredApiKey("whk_expired");
    mockFetch(
      stubResponse(
        { error: { code: "unauthorized", message: "Invalid API key" } },
        401,
      ),
    );
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);

    await expect(api.listEndpoints()).rejects.toBeInstanceOf(ApiError);

    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener(UNAUTHORIZED_EVENT, listener);
  });

  it("parses the D18 error envelope and field issues", () => {
    const error = new ApiError(400, "validation_error", "Validation failed", {
      issues: [
        {
          path: "url",
          message: "must be a valid https URL",
          code: "invalid_format",
        },
        { message: "unexpected field" },
        "not-an-issue",
      ],
    });

    expect(error.issues).toEqual([
      {
        path: "url",
        message: "must be a valid https URL",
        code: "invalid_format",
      },
      { message: "unexpected field" },
    ]);
    expect(fieldIssue(error, "url")).toBe("must be a valid https URL");
    expect(fieldIssue(error, "event_types")).toBeUndefined();
    expect(describeError(error)).toBe(
      "Validation failed: url must be a valid https URL; unexpected field",
    );
  });

  it("surfaces envelope code, message, and issues from a failed request", async () => {
    mockFetch(
      stubResponse(
        {
          error: {
            code: "validation_error",
            message: "Request validation failed",
            details: {
              issues: [
                {
                  path: "event_types",
                  message: "must contain at most 50 items",
                  code: "too_big",
                },
              ],
            },
          },
        },
        400,
      ),
    );

    const caught = await api
      .createEndpoint({ url: "https://example.com/hook" })
      .catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    const error = caught as ApiError;
    expect(error.status).toBe(400);
    expect(error.code).toBe("validation_error");
    expect(error.message).toBe("Request validation failed");
    expect(fieldIssue(error, "event_types")).toBe(
      "must contain at most 50 items",
    );
  });

  it("falls back to a generic message for non-JSON error responses", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => "<html>Bad Gateway</html>",
    }));
    vi.stubGlobal("fetch", fetchMock);

    const caught = await api.listEvents().catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({
      status: 502,
      code: "http_error",
      message: "Request failed with status 502.",
    });
  });

  it("maps fetch rejections to a friendly network error", async () => {
    mockFetch(async () => {
      throw new TypeError("Failed to fetch");
    });

    const caught = await api.listDeliveries().catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 0, code: "network_error" });
    expect(describeError(caught)).toContain("Could not reach the API");
  });

  it("sends JSON bodies and returns parsed responses for mutations", async () => {
    const fetchMock = mockFetch(
      stubResponse(
        {
          id: "ep_1",
          url: "https://example.com/hook",
          is_active: true,
          event_types: ["order.created"],
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          signing_secret: "whsec_once",
        },
        201,
      ),
    );

    const created = await api.createEndpoint({
      url: "https://example.com/hook",
      event_types: ["order.created"],
    });

    expect(created.signing_secret).toBe("whsec_once");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/endpoints");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      url: "https://example.com/hook",
      event_types: ["order.created"],
    });
  });

  it("resolves undefined for 204 responses", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 204,
      text: async () => "",
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.deleteEndpoint("ep_1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
