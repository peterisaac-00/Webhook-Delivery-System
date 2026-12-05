import type { RequestHandler } from "express";

import { parseCreateEndpointInput } from "../endpoints/create-endpoint.js";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "../endpoints/signing-secret.js";
import type { Endpoint, PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "./errors.js";

export interface EndpointRoutesOptions {
  prisma: PrismaClient;
  /** AES-256-GCM master key from startup config (D4). */
  secretEncryptionKey: Buffer;
  /** D30: plain http endpoint URLs are rejected unless explicitly enabled. */
  allowInsecureHttp: boolean;
}

/**
 * D34 endpoint representation. It deliberately omits secret ciphertext, key
 * version, soft-delete state, and ownership.
 */
export interface EndpointResponse {
  id: string;
  url: string;
  is_active: boolean;
  event_types: string[];
  created_at: string;
  updated_at: string;
}

function toEndpointResponse(endpoint: Endpoint): EndpointResponse {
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

      response.status(201).json({
        ...toEndpointResponse(endpoint),
        signing_secret: signingSecret,
      });
    } catch (error) {
      next(error);
    }
  };
}
