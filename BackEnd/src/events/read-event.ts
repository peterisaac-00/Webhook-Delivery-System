import { z } from "zod";

import type { Event } from "../generated/prisma/client.js";

/** D17 list defaults shared by every read endpoint. */
export const EVENTS_DEFAULT_LIMIT = 20;
export const EVENTS_MAX_LIMIT = 100;
export const EVENTS_DEFAULT_OFFSET = 0;

export interface EventListQuery {
  limit: number;
  offset: number;
}

/**
 * D17: `limit` defaults to 20 and is capped at 100; `offset` defaults to 0.
 * Coercion keeps the values numeric while rejecting non-integers, negatives,
 * and over-limit windows with the standard `validation_error` (D18/D29).
 */
const eventListQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(EVENTS_MAX_LIMIT)
    .default(EVENTS_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(EVENTS_DEFAULT_OFFSET),
});

export function parseEventListQuery(query: unknown): EventListQuery {
  return eventListQuerySchema.parse(query);
}

/**
 * D29: path IDs must be valid UUIDs and malformed IDs return 400
 * `validation_error`. Parsing the whole params object keeps the reported issue
 * path as `id`.
 */
const eventIdParamsSchema = z.object({ id: z.uuid() });

export function parseEventIdParam(params: unknown): string {
  return eventIdParamsSchema.parse(params).id;
}

/** Only the public columns are readable, so owner and raw payload stay internal. */
export type EventPublicRow = Pick<Event, "id" | "type" | "payload" | "createdAt">;

/** D34 event representation: id, type, payload, created_at; user_id is omitted. */
export interface EventResponse {
  id: string;
  type: string;
  payload: EventPublicRow["payload"];
  created_at: string;
}

export function toEventResponse(event: EventPublicRow): EventResponse {
  return {
    id: event.id,
    type: event.type,
    payload: event.payload,
    created_at: event.createdAt.toISOString(),
  };
}
