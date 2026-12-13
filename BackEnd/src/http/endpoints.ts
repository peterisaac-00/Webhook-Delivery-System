import type { RequestHandler } from "express";

import { parseCreateEndpointInput } from "../endpoints/create-endpoint.js";
import {
  parseEndpointIdParam,
  parseEndpointListQuery,
} from "../endpoints/read-endpoint.js";
import {
  toEndpointResponse,
  toEndpointWithSecretResponse,
  type EndpointResponse,
} from "../endpoints/representation.js";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../endpoints/signing-secret.js";
import { parseUpdateEndpointInput } from "../endpoints/update-endpoint.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  resolveAndValidateTarget,
  SsrfBlockedError,
  SsrfResolutionError,
  type SsrfOptions,
} from "../security/ssrf.js";
import { AppError } from "./errors.js";

export interface EndpointRoutesOptions {
  prisma: PrismaClient;
  /** AES-256-GCM master key from startup config (D4). */
  secretEncryptionKey: Buffer;
  /** D30: plain http endpoint URLs are rejected unless explicitly enabled. */
  allowInsecureHttp: boolean;
  /** Test seam for deterministic DNS; production uses the system resolver. */
  ssrf?: SsrfOptions;
}

/**
 * D34 endpoint representation. The shared serializer in `representation.ts`
 * deliberately omits secret ciphertext, key version, soft-delete state, and
 * ownership; it is re-exported here so callers keep a single public shape.
 */
export type { EndpointResponse };

/** Columns the D34 representation can read; secret and internal fields stay out. */
const ENDPOINT_PUBLIC_SELECT = {
  id: true,
  url: true,
  isActive: true,
  eventTypes: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Ownership and soft-delete scope for every single-endpoint route. An endpoint
 * that exists but belongs to another user, or was soft-deleted, is
 * indistinguishable from a missing one and returns 404 (D7/D16/D18).
 */
function endpointOwnershipWhere(id: string, userId: string) {
  return { id, userId, deletedAt: null } as const;
}

/**
 * D14/D31: resolve every A/AAAA record and map a blocked or unresolvable target
 * to the documented D18 error. A blocked address never leaks the resolved IP.
 */
async function assertAllowedEndpointUrl(
  url: string,
  options: EndpointRoutesOptions,
): Promise<void> {
  try {
    await resolveAndValidateTarget(url, options.ssrf);
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      throw new AppError(400, "ssrf_blocked", "Endpoint URL is not allowed", {
        category: error.category,
      });
    }

    if (error instanceof SsrfResolutionError) {
      throw new AppError(400, "validation_error", "Request validation failed", {
        issues: [
          {
            path: "url",
            message: "could not be resolved",
            code: "custom",
          },
        ],
      });
    }

    throw error;
  }
}

/**
 * `POST /api/v1/endpoints` (D4/D8/D29/D30/D34). The owner comes from the
 * authenticated key, never from the request body. The signing secret is
 * generated server-side, stored only as ciphertext, and returned exactly once
 * in this response.
 */
export function createEndpointHandler(options: EndpointRoutesOptions): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const input = parseCreateEndpointInput(request.body, {
        allowInsecureHttp: options.allowInsecureHttp,
      });

      // D14/D31: resolve every A/AAAA record on create.
      await assertAllowedEndpointUrl(input.url, options);

      const signingSecret = generateSigningSecret();
      const endpoint = await options.prisma.endpoint.create({
        data: {
          userId: request.auth.userId,
          url: input.url,
          isActive: input.isActive,
          eventTypes: input.eventTypes,
          signingSecretCiphertext: encryptSigningSecret(
            signingSecret,
            options.secretEncryptionKey,
          ),
          secretKeyVersion: 1,
        },
      });

      response
        .status(201)
        .json(toEndpointWithSecretResponse(endpoint, signingSecret));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `GET /api/v1/endpoints` (D7/D16/D17/D34). Lists only the authenticated
 * user's non-deleted endpoints; soft-deleted rows stay out of every list.
 */
export function createEndpointListHandler(
  options: EndpointRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const { limit, offset } = parseEndpointListQuery(request.query);
      const where = { userId: request.auth.userId, deletedAt: null };

      // D17: created_at DESC, id DESC keeps the ordering stable for ties.
      const [endpoints, total] = await Promise.all([
        options.prisma.endpoint.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit,
          skip: offset,
          select: ENDPOINT_PUBLIC_SELECT,
        }),
        options.prisma.endpoint.count({ where }),
      ]);

      response.status(200).json({
        data: endpoints.map(toEndpointResponse),
        pagination: { limit, offset, total },
      });
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `GET /api/v1/endpoints/:id` (D7/D18/D34). Cross-user and soft-deleted
 * endpoints return the same 404 as an unknown ID.
 */
export function createEndpointDetailHandler(
  options: EndpointRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const endpointId = parseEndpointIdParam(request.params);
      const endpoint = await options.prisma.endpoint.findFirst({
        where: endpointOwnershipWhere(endpointId, request.auth.userId),
        select: ENDPOINT_PUBLIC_SELECT,
      });

      if (endpoint === null) {
        throw new AppError(404, "not_found", "Endpoint not found");
      }

      response.status(200).json(toEndpointResponse(endpoint));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `PATCH /api/v1/endpoints/:id` (D4/D7/D14/D29/D30/D34). Only `url`,
 * `is_active`, and `event_types` are writable; secrets, ownership, and
 * server-managed columns are rejected by strict validation. The effective URL
 * is re-validated for SSRF on every update, so a stored target cannot become
 * unsafe between create and delivery.
 */
export function createEndpointUpdateHandler(
  options: EndpointRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const endpointId = parseEndpointIdParam(request.params);
      const input = parseUpdateEndpointInput(request.body, {
        allowInsecureHttp: options.allowInsecureHttp,
      });

      const existing = await options.prisma.endpoint.findFirst({
        where: endpointOwnershipWhere(endpointId, request.auth.userId),
        select: ENDPOINT_PUBLIC_SELECT,
      });

      if (existing === null) {
        throw new AppError(404, "not_found", "Endpoint not found");
      }

      // D14/D31: re-run SSRF validation on update against the effective URL.
      await assertAllowedEndpointUrl(input.url ?? existing.url, options);

      const endpoint = await options.prisma.endpoint.update({
        where: { id: existing.id },
        data: {
          ...(input.url === undefined ? {} : { url: input.url }),
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
          ...(input.eventTypes === undefined
            ? {}
            : { eventTypes: input.eventTypes }),
        },
        select: ENDPOINT_PUBLIC_SELECT,
      });

      response.status(200).json(toEndpointResponse(endpoint));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `POST /api/v1/endpoints/:id/rotate-secret` (D4/D7/D34). Rotation immediately
 * replaces the previous secret, keeps the same master-key version, and returns
 * the new plaintext exactly once. GET, list, and PATCH still never expose it.
 */
export function createEndpointRotateSecretHandler(
  options: EndpointRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const endpointId = parseEndpointIdParam(request.params);
      const existing = await options.prisma.endpoint.findFirst({
        where: endpointOwnershipWhere(endpointId, request.auth.userId),
        select: { id: true },
      });

      if (existing === null) {
        throw new AppError(404, "not_found", "Endpoint not found");
      }

      const signingSecret = generateSigningSecret();
      const endpoint = await options.prisma.endpoint.update({
        where: { id: existing.id },
        data: {
          signingSecretCiphertext: encryptSigningSecret(
            signingSecret,
            options.secretEncryptionKey,
          ),
        },
        select: ENDPOINT_PUBLIC_SELECT,
      });

      response
        .status(200)
        .json(toEndpointWithSecretResponse(endpoint, signingSecret));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `DELETE /api/v1/endpoints/:id` (D7/D16/D34). Soft delete only: the row stays
 * for delivery history, `is_active` is cleared, and the endpoint disappears
 * from lists and fan-out. Repeating the delete returns 404.
 */
export function createEndpointDeleteHandler(
  options: EndpointRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const endpointId = parseEndpointIdParam(request.params);
      const result = await options.prisma.endpoint.updateMany({
        where: endpointOwnershipWhere(endpointId, request.auth.userId),
        data: { isActive: false, deletedAt: new Date() },
      });

      if (result.count === 0) {
        throw new AppError(404, "not_found", "Endpoint not found");
      }

      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}
