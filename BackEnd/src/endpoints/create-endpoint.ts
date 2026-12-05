import { z } from "zod";

/**
 * Endpoint input limits from D29:
 *   - URL is absolute http/https, at most 2,048 characters, with no embedded
 *     credentials or fragment.
 *   - event_types is trimmed, de-duplicated, at most 50 entries, and each entry
 *     is 1-100 characters.
 */
export const ENDPOINT_URL_MAX_LENGTH = 2048;
export const ENDPOINT_EVENT_TYPES_MAX = 50;
export const ENDPOINT_EVENT_TYPE_MAX_LENGTH = 100;

export interface EndpointUrlPolicy {
  /** D30: plain http is accepted only when ALLOW_INSECURE_HTTP=true. */
  allowInsecureHttp: boolean;
}

export interface CreateEndpointInput {
  url: string;
  isActive: boolean;
  eventTypes: string[];
}

function endpointUrlSchema(policy: EndpointUrlPolicy) {
  return z
    .string()
    .trim()
    .min(1, { message: "is required" })
    .max(ENDPOINT_URL_MAX_LENGTH, {
      message: `must be at most ${ENDPOINT_URL_MAX_LENGTH} characters`,
    })
    .superRefine((value, ctx) => {
      let url: URL;

      try {
        url = new URL(value);
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "must be an absolute http or https URL",
        });
        return;
      }

      if (url.protocol !== "http:" && url.protocol !== "https:") {
        ctx.addIssue({
          code: "custom",
          message: "must use http or https",
        });
      } else if (url.hostname === "") {
        ctx.addIssue({
          code: "custom",
          message: "must include a hostname",
        });
      }

      if (url.protocol === "http:" && !policy.allowInsecureHttp) {
        ctx.addIssue({
          code: "custom",
          message: "must use https unless insecure http is enabled",
        });
      }

      if (url.username !== "" || url.password !== "") {
        ctx.addIssue({
          code: "custom",
          message: "must not include embedded credentials",
        });
      }

      if (url.hash !== "") {
        ctx.addIssue({
          code: "custom",
          message: "must not include a fragment",
        });
      }
    });
}

const eventTypeSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, { message: "must not be empty" })
      .max(ENDPOINT_EVENT_TYPE_MAX_LENGTH, {
        message: `must be at most ${ENDPOINT_EVENT_TYPE_MAX_LENGTH} characters`,
      }),
  );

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
      event_types: z
        .array(eventTypeSchema)
        .max(ENDPOINT_EVENT_TYPES_MAX, {
          message: `must contain at most ${ENDPOINT_EVENT_TYPES_MAX} entries`,
        })
        .optional()
        .default([])
        .transform((types) => [...new Set(types)]),
    })
    .strict();

  const parsed = schema.parse(body);

  return {
    url: parsed.url,
    isActive: parsed.is_active,
    eventTypes: parsed.event_types,
  };
}
