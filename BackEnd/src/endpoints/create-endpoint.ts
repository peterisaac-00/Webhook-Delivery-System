import { z } from "zod";

import {
  endpointEventTypesSchema,
  endpointUrlSchema,
  type EndpointUrlPolicy,
} from "./validation.js";

export interface CreateEndpointInput {
  url: string;
  isActive: boolean;
  eventTypes: string[];
}

/**
 * Validates and normalizes a `POST /api/v1/endpoints` body. `.strict()` rejects
 * unknown user-facing fields, which covers client-supplied secrets and
 * ownership fields such as `user_id` (D4/D7/D29).
 */
export function parseCreateEndpointInput(
  body: unknown,
  policy: EndpointUrlPolicy,
): CreateEndpointInput {
  const schema = z
    .object({
      url: endpointUrlSchema(policy),
      is_active: z.boolean().optional().default(true),
      event_types: endpointEventTypesSchema.optional().default([]),
    })
    .strict();

  const parsed = schema.parse(body);

  return {
    url: parsed.url,
    isActive: parsed.is_active,
    eventTypes: parsed.event_types,
  };
}
