import { z } from "zod";

import type {
  Delivery,
  DeliveryAttempt,
} from "../generated/prisma/client.js";

/** D17 list defaults shared by the delivery list and attempts view. */
export const DELIVERIES_DEFAULT_LIMIT = 20;
export const DELIVERIES_MAX_LIMIT = 100;
export const DELIVERIES_DEFAULT_OFFSET = 0;

/** D10: the four delivery statuses accepted by the documented status filter. */
export const DELIVERY_STATUSES = [
  "pending",
  "success",
  "retrying",
  "failed",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface DeliveryListQuery {
  limit: number;
  offset: number;
  status?: DeliveryStatus;
}

export interface DeliveryAttemptListQuery {
  limit: number;
  offset: number;
}

/**
 * D17: `limit` defaults to 20 and is capped at 100; `offset` defaults to 0.
 * Coercion keeps the values numeric while rejecting non-integers, negatives,
 * and over-limit windows with the standard `validation_error` (D18/D29).
 */
const paginationQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(DELIVERIES_MAX_LIMIT)
    .default(DELIVERIES_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(DELIVERIES_DEFAULT_OFFSET),
});

/**
 * D17: the only documented delivery filter is `status`; an unknown value is a
 * request-validation failure rather than an empty page (D18/D29).
 */
const deliveryListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(DELIVERY_STATUSES).optional(),
});

export function parseDeliveryListQuery(query: unknown): DeliveryListQuery {
  return deliveryListQuerySchema.parse(query);
}

export function parseDeliveryAttemptListQuery(
  query: unknown,
): DeliveryAttemptListQuery {
  return paginationQuerySchema.parse(query);
}

/**
 * D29: path IDs must be valid UUIDs and malformed IDs return 400
 * `validation_error`. Parsing the whole params object keeps the reported issue
 * path as `id`.
 */
const deliveryIdParamsSchema = z.object({ id: z.uuid() });

export function parseDeliveryIdParam(params: unknown): string {
  return deliveryIdParamsSchema.parse(params).id;
}

export type DeliveryRecord = Pick<
  Delivery,
  | "id"
  | "eventId"
  | "endpointId"
  | "status"
  | "attemptCount"
  | "createdAt"
  | "updatedAt"
>;

export type DeliveryAttemptRecord = Pick<
  DeliveryAttempt,
  | "id"
  | "deliveryId"
  | "attemptNumber"
  | "statusCode"
  | "responseBody"
  | "error"
  | "classification"
  | "createdAt"
>;

/** D34 delivery representation. Ownership and claim fields stay internal. */
export interface DeliveryResponse {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: string;
  attempt_count: number;
  created_at: string;
  updated_at: string;
}

/** D34 attempt representation. Internal column names such as error_code stay out. */
export interface DeliveryAttemptResponse {
  id: string;
  delivery_id: string;
  attempt_number: number;
  status_code: number | null;
  response_body: string | null;
  error: string | null;
  classification: string;
  created_at: string;
}

export function toDeliveryResponse(delivery: DeliveryRecord): DeliveryResponse {
  return {
    id: delivery.id,
    event_id: delivery.eventId,
    endpoint_id: delivery.endpointId,
    status: delivery.status,
    attempt_count: delivery.attemptCount,
    created_at: delivery.createdAt.toISOString(),
    updated_at: delivery.updatedAt.toISOString(),
  };
}

export function toDeliveryAttemptResponse(
  attempt: DeliveryAttemptRecord,
): DeliveryAttemptResponse {
  return {
    id: attempt.id,
    delivery_id: attempt.deliveryId,
    attempt_number: attempt.attemptNumber,
    status_code: attempt.statusCode,
    response_body: attempt.responseBody,
    error: attempt.error,
    classification: attempt.classification,
    created_at: attempt.createdAt.toISOString(),
  };
}
