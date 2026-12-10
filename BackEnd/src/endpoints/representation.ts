import type { Endpoint } from "../generated/prisma/client.js";

/**
 * D34 endpoint representation. The source type deliberately includes only the
 * public columns, so the serializer cannot read the signing-secret ciphertext,
 * the key version, the soft-delete marker, or the owner even when it receives a
 * full endpoint row.
 */
export type EndpointPublicRow = Pick<
  Endpoint,
  "id" | "url" | "isActive" | "eventTypes" | "createdAt" | "updatedAt"
>;

/** D34: every endpoint response uses exactly these six fields. */
export const ENDPOINT_RESPONSE_FIELDS = Object.freeze([
  "id",
  "url",
  "is_active",
  "event_types",
  "created_at",
  "updated_at",
] as const);

export interface EndpointResponse {
  id: string;
  url: string;
  is_active: boolean;
  event_types: string[];
  created_at: string;
  updated_at: string;
}

export interface EndpointWithSecretResponse extends EndpointResponse {
  /** D4: plaintext signing secret, returned exactly once on create/rotation. */
  signing_secret: string;
}

/**
 * The only endpoint response builder for GET, list, PATCH, and the public half
 * of create/rotate (D4/D34). Secret columns are not part of the input type and
 * are never copied into the result.
 */
export function toEndpointResponse(endpoint: EndpointPublicRow): EndpointResponse {
  return {
    id: endpoint.id,
    url: endpoint.url,
    is_active: endpoint.isActive,
    event_types: endpoint.eventTypes,
    created_at: endpoint.createdAt.toISOString(),
    updated_at: endpoint.updatedAt.toISOString(),
  };
}

/**
 * D4/D34: adds the plaintext signing secret only when the caller explicitly
 * passes one. Create and rotate-secret are the only callers allowed to do so;
 * every other route uses `toEndpointResponse`.
 */
export function toEndpointWithSecretResponse(
  endpoint: EndpointPublicRow,
  signingSecret: string,
): EndpointWithSecretResponse {
  return {
    ...toEndpointResponse(endpoint),
    signing_secret: signingSecret,
  };
}
