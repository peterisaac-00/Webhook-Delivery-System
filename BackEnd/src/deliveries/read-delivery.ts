import { z } from "zod";

import type {
  Delivery,
  DeliveryAttempt,
} from "../generated/prisma/client.js";

/** D17: list defaults used by the attempts view until M4.2 adds query parsing. */
export const ATTEMPTS_DEFAULT_LIMIT = 20;
export const ATTEMPTS_DEFAULT_OFFSET = 0;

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
