import { getStoredApiKey } from "./session";
import type {
  CreateEndpointBody,
  CreateEventResponse,
  Delivery,
  DeliveryAttempt,
  DeliveryStatus,
  Endpoint,
  EndpointWithSecret,
  EventRecord,
  Paginated,
  RetryDeliveryResponse,
  UpdateEndpointBody,
} from "./types";

export const UNAUTHORIZED_EVENT = "wds:unauthorized";

export interface ValidationIssue {
  path?: string;
  message?: string;
  code?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly issues: ValidationIssue[];

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.issues = extractIssues(details);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractIssues(
  details: Record<string, unknown> | undefined,
): ValidationIssue[] {
  if (details === undefined || !Array.isArray(details["issues"])) {
    return [];
  }

  return details["issues"]
    .filter(isRecord)
    .map((issue) => ({
      ...(typeof issue["path"] === "string" && issue["path"] !== ""
        ? { path: issue["path"] }
        : {}),
      ...(typeof issue["message"] === "string"
        ? { message: issue["message"] }
        : {}),
      ...(typeof issue["code"] === "string" ? { code: issue["code"] } : {}),
    }));
}

/** Human-readable summary for banners and toasts. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.issues.length > 0) {
      const detail = error.issues
        .map((issue) =>
          issue.path !== undefined
            ? `${issue.path} ${issue.message ?? "is invalid"}`
            : (issue.message ?? "is invalid"),
        )
        .join("; ");
      return `${error.message}: ${detail}`;
    }
    return error.message;
  }
  if (error instanceof Error && error.message !== "") {
    return error.message;
  }
  return "Something went wrong. Try again.";
}

/** Field-level message from a D18 validation error, if one matches the field. */
export function fieldIssue(error: unknown, field: string): string | undefined {
  if (!(error instanceof ApiError)) {
    return undefined;
  }
  const issue = error.issues.find((item) => item.path === field);
  return issue?.message;
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return (configured ?? "").trim().replace(/\/+$/, "");
}

/** Short label for the connection card: host when absolute, else proxy/same-origin. */
export function apiTargetLabel(): string {
  const base = getApiBaseUrl();
  if (base === "") {
    return typeof window === "undefined"
      ? "/api"
      : `${window.location.host}/api`;
  }
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Validate a key before storing it; suppress the global 401 handler. */
  explicitKey?: string;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = options.explicitKey ?? getStoredApiKey();
  if (key !== null && key !== "") {
    headers["Authorization"] = `Bearer ${key}`;
  }

  const init: RequestInit = {
    method: options.method ?? "GET",
    headers,
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}${path}`, init);
  } catch {
    throw new ApiError(
      0,
      "network_error",
      "Could not reach the API. Check that the backend is running and try again.",
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let payload: unknown;
  if (text !== "") {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = undefined;
    }
  }

  if (!response.ok) {
    const envelope =
      isRecord(payload) && isRecord(payload["error"])
        ? payload["error"]
        : undefined;
    const code =
      typeof envelope?.["code"] === "string"
        ? envelope["code"]
        : "http_error";
    const message =
      typeof envelope?.["message"] === "string"
        ? envelope["message"]
        : `Request failed with status ${response.status}.`;
    const details = isRecord(envelope?.["details"])
      ? envelope["details"]
      : undefined;

    if (response.status === 401 && options.explicitKey === undefined) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }

    throw new ApiError(response.status, code, message, details);
  }

  return payload as T;
}

function withQuery(
  path: string,
  params: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) {
      search.set(name, String(value));
    }
  }
  const query = search.toString();
  return query === "" ? path : `${path}?${query}`;
}

export interface ListParams {
  limit?: number;
  offset?: number;
}

export interface DeliveryListParams extends ListParams {
  status?: DeliveryStatus;
}

export const api = {
  listEndpoints(params: ListParams = {}, explicitKey?: string): Promise<Paginated<Endpoint>> {
    return request<Paginated<Endpoint>>(
      withQuery("/api/v1/endpoints", {
        limit: params.limit,
        offset: params.offset,
      }),
      explicitKey === undefined ? {} : { explicitKey },
    );
  },

  getEndpoint(id: string): Promise<Endpoint> {
    return request<Endpoint>(`/api/v1/endpoints/${encodeURIComponent(id)}`);
  },

  createEndpoint(body: CreateEndpointBody): Promise<EndpointWithSecret> {
    return request<EndpointWithSecret>("/api/v1/endpoints", {
      method: "POST",
      body,
    });
  },

  updateEndpoint(id: string, body: UpdateEndpointBody): Promise<Endpoint> {
    return request<Endpoint>(
      `/api/v1/endpoints/${encodeURIComponent(id)}`,
      { method: "PATCH", body },
    );
  },

  deleteEndpoint(id: string): Promise<void> {
    return request<void>(`/api/v1/endpoints/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  rotateEndpointSecret(id: string): Promise<EndpointWithSecret> {
    return request<EndpointWithSecret>(
      `/api/v1/endpoints/${encodeURIComponent(id)}/rotate-secret`,
      { method: "POST" },
    );
  },

  listEvents(params: ListParams = {}): Promise<Paginated<EventRecord>> {
    return request<Paginated<EventRecord>>(
      withQuery("/api/v1/events", {
        limit: params.limit,
        offset: params.offset,
      }),
    );
  },

  getEvent(id: string): Promise<EventRecord> {
    return request<EventRecord>(`/api/v1/events/${encodeURIComponent(id)}`);
  },

  createEvent(body: {
    type: string;
    payload: unknown;
  }): Promise<CreateEventResponse> {
    return request<CreateEventResponse>("/api/v1/events", {
      method: "POST",
      body,
    });
  },

  listDeliveries(
    params: DeliveryListParams = {},
  ): Promise<Paginated<Delivery>> {
    return request<Paginated<Delivery>>(
      withQuery("/api/v1/deliveries", {
        limit: params.limit,
        offset: params.offset,
        status: params.status,
      }),
    );
  },

  getDelivery(id: string): Promise<Delivery> {
    return request<Delivery>(`/api/v1/deliveries/${encodeURIComponent(id)}`);
  },

  listDeliveryAttempts(
    id: string,
    params: ListParams = {},
  ): Promise<Paginated<DeliveryAttempt>> {
    return request<Paginated<DeliveryAttempt>>(
      withQuery(`/api/v1/deliveries/${encodeURIComponent(id)}/attempts`, {
        limit: params.limit,
        offset: params.offset,
      }),
    );
  },

  retryDelivery(id: string): Promise<RetryDeliveryResponse> {
    return request<RetryDeliveryResponse>(
      `/api/v1/deliveries/${encodeURIComponent(id)}/retry`,
      { method: "POST" },
    );
  },
};
