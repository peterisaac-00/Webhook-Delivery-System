import { z } from "zod";

/** D17 list defaults shared by the endpoint list. */
export const ENDPOINTS_DEFAULT_LIMIT = 20;
export const ENDPOINTS_MAX_LIMIT = 100;
export const ENDPOINTS_DEFAULT_OFFSET = 0;

export interface EndpointListQuery {
  limit: number;
  offset: number;
}

/**
 * D17: `limit` defaults to 20 and is capped at 100; `offset` defaults to 0.
 * Coercion keeps the values numeric while rejecting non-integers, negatives,
 * and over-limit windows with the standard `validation_error` (D18/D29).
 */
const endpointListQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ENDPOINTS_MAX_LIMIT)
    .default(ENDPOINTS_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(ENDPOINTS_DEFAULT_OFFSET),
});

export function parseEndpointListQuery(query: unknown): EndpointListQuery {
  return endpointListQuerySchema.parse(query);
}

/**
 * D29: path IDs must be valid UUIDs and malformed IDs return 400
 * `validation_error`. Parsing the whole params object keeps the reported issue
 * path as `id`.
 */
const endpointIdParamsSchema = z.object({ id: z.uuid() });

export function parseEndpointIdParam(params: unknown): string {
  return endpointIdParamsSchema.parse(params).id;
}
