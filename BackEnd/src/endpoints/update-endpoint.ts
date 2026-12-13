import { z } from "zod";

import {
  endpointEventTypesSchema,
  endpointUrlSchema,
  type EndpointUrlPolicy,
} from "./validation.js";

/**
 * Every field is optional so PATCH is a partial update. Absent fields are
 * omitted from the result instead of being written back as `undefined`, which
 * keeps a PATCH of one field from clearing the others.
 */
export interface UpdateEndpointInput {
  url?: string;
  isActive?: boolean;
  eventTypes?: string[];
}

/**
 * Validates and normalizes a `PATCH /api/v1/endpoints/:id` body (D4/D7/D29).
 * `.strict()` rejects unknown fields, including client-supplied secrets,
 * ownership fields such as `user_id`, and server-managed columns.
 */
export function parseUpdateEndpointInput(
  body: unknown,
  policy: EndpointUrlPolicy,
): UpdateEndpointInput {
  const schema = z
    .object({
      url: endpointUrlSchema(policy).optional(),
      is_active: z.boolean().optional(),
      event_types: endpointEventTypesSchema.optional(),
    })
    .strict();

  const parsed = schema.parse(body);

  return {
    ...(parsed.url === undefined ? {} : { url: parsed.url }),
    ...(parsed.is_active === undefined ? {} : { isActive: parsed.is_active }),
    ...(parsed.event_types === undefined
      ? {}
      : { eventTypes: parsed.event_types }),
  };
}
