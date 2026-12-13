import { z } from "zod";

export interface CreateApiKeyInput {
  userId: string;
}

/**
 * Validates a `POST /api/v1/api-keys` body. Admin key creation must name the
 * target `user_id` explicitly (D7). `.strict()` rejects unknown fields,
 * including client-supplied secret metadata such as `key`, `key_hash`, or
 * `prefix` (D3/D29).
 */
export function parseCreateApiKeyInput(body: unknown): CreateApiKeyInput {
  const parsed = z.object({ user_id: z.uuid() }).strict().parse(body);

  return { userId: parsed.user_id };
}
