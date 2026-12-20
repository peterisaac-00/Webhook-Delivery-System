export interface Pagination {
  limit: number;
  offset: number;
  total: number;
}

export interface Paginated<T> {
  data: T[];
  pagination: Pagination;
}

export type DeliveryStatus = "pending" | "retrying" | "success" | "failed";

export type AttemptClassification = "success" | "retryable" | "terminal";

export interface Endpoint {
  id: string;
  url: string;
  is_active: boolean;
  event_types: string[];
  created_at: string;
  updated_at: string;
}

export interface EndpointWithSecret extends Endpoint {
  signing_secret: string;
}

export interface EventRecord {
  id: string;
  type: string;
  payload: unknown;
  created_at: string;
}

export interface Delivery {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: DeliveryStatus;
  attempt_count: number;
  created_at: string;
  updated_at: string;
}

export interface DeliveryAttempt {
  id: string;
  delivery_id: string;
  attempt_number: number;
  status_code: number | null;
  response_body: string | null;
  error: string | null;
  classification: AttemptClassification;
  created_at: string;
}

export interface CreateEndpointBody {
  url: string;
  is_active?: boolean;
  event_types?: string[];
}

export interface UpdateEndpointBody {
  url?: string;
  is_active?: boolean;
  event_types?: string[];
}

export interface CreateEventResponse {
  event_id: string;
  delivery_count: number;
}

export interface RetryDeliveryResponse {
  delivery_id: string;
}
