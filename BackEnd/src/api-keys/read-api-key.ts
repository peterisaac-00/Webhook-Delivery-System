import { z } from "zod";

import type { ApiKey } from "../generated/prisma/client.js";

/** D17 list defaults shared by the API-key list. */
export const API_KEYS_DEFAULT_LIMIT = 20;
export const API_KEYS_MAX_LIMIT = 100;
export const API_KEYS_DEFAULT_OFFSET = 0;

export interface ApiKeyListQuery {
  limit: number;
  offset: number;
}

/**
 * D17: `limit` defaults to 20 and is capped at 100; `offset` defaults to 0.
 * Coercion keeps the values numeric while rejecting non-integers, negatives,
 * and over-limit windows with the standard `validation_error` (D18/D29).
 */
const apiKeyListQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(API_KEYS_MAX_LIMIT)
    .default(API_KEYS_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(API_KEYS_DEFAULT_OFFSET),
});

export function parseApiKeyListQuery(query: unknown): ApiKeyListQuery {
  return apiKeyListQuerySchema.parse(query);
}

/**
 * D29: path IDs must be valid UUIDs and malformed IDs return 400
 * `validation_error`. Parsing the whole params object keeps the reported issue
 * path as `id`.
 */
const apiKeyIdParamsSchema = z.object({ id: z.uuid() });

export function parseApiKeyIdParam(params: unknown): string {
  return apiKeyIdParamsSchema.parse(params).id;
}

/** Only the public columns are readable, so the hash can never be serialized. */
export type ApiKeyPublicRow = Pick<
  ApiKey,
  "id" | "userId" | "prefix" | "lastFour" | "createdAt"
>;

/** D34: every API-key response uses exactly these five fields. */
export const API_KEY_RESPONSE_FIELDS = Object.freeze([
  "id",
  "user_id",
  "prefix",
  "last_four",
  "created_at",
] as const);

export interface ApiKeyResponse {
  id: string;
  user_id: string;
  prefix: string;
  last_four: string;
  created_at: string;
}

export interface ApiKeyWithSecretResponse extends ApiKeyResponse {
  /** D3: plaintext key, returned exactly once on create. */
  api_key: string;
}

/**
 * The only API-key response builder for list and the public half of create
 * (D34). The hash column is not part of the input type and is never copied
 * into the result.
 */
export function toApiKeyResponse(apiKey: ApiKeyPublicRow): ApiKeyResponse {
  return {
    id: apiKey.id,
    user_id: apiKey.userId,
    prefix: apiKey.prefix,
    last_four: apiKey.lastFour,
    created_at: apiKey.createdAt.toISOString(),
  };
}

/**
 * D3/D34: adds the plaintext key only when the caller explicitly passes one.
 * `POST /api/v1/api-keys` is the only caller allowed to do so.
 */
export function toApiKeyWithSecretResponse(
  apiKey: ApiKeyPublicRow,
  plaintextApiKey: string,
): ApiKeyWithSecretResponse {
  return {
    ...toApiKeyResponse(apiKey),
    api_key: plaintextApiKey,
  };
}
