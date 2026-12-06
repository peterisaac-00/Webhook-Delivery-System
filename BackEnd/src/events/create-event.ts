import { z } from "zod";

/**
 * D28/D29 ingestion input limits:
 *   - `type` is free-form, trimmed, and 1-100 characters.
 *   - `payload` is a JSON object or array.
 *   - unknown fields, including client-supplied identifiers and ownership
 *     fields, are rejected.
 */
export const EVENT_TYPE_MAX_LENGTH = 100;

export type EventPayload = Record<string, unknown> | unknown[];

export interface CreateEventInput {
  type: string;
  payload: EventPayload;
}

const payloadSchema = z.custom<EventPayload>(
  (value) =>
    Array.isArray(value) || (typeof value === "object" && value !== null),
  { message: "must be a JSON object or array" },
);

const typeSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, { message: "must not be empty" })
      .max(EVENT_TYPE_MAX_LENGTH, {
        message: `must be at most ${EVENT_TYPE_MAX_LENGTH} characters`,
      }),
  );

/**
 * Validates a `POST /api/v1/events` body (D28/D29). `.strict()` rejects every
 * field outside `type` and `payload`, which covers `id`, `event_id`, `user_id`,
 * timestamps, and secret fields.
 */
export function parseCreateEventInput(body: unknown): CreateEventInput {
  const schema = z
    .object({
      type: typeSchema,
      payload: payloadSchema,
    })
    .strict();

  return schema.parse(body);
}
