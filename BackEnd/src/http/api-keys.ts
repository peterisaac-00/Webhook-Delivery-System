import type { RequestHandler } from "express";

import { generateApiKey } from "../auth/api-key.js";
import { parseCreateApiKeyInput } from "../api-keys/create-api-key.js";
import {
  parseApiKeyIdParam,
  parseApiKeyListQuery,
  toApiKeyResponse,
  toApiKeyWithSecretResponse,
} from "../api-keys/read-api-key.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "./errors.js";

export interface ApiKeyRoutesOptions {
  prisma: PrismaClient;
}

/** Columns the D34 representation can read; the hash stays out (D3/D34). */
const API_KEY_PUBLIC_SELECT = {
  id: true,
  userId: true,
  prefix: true,
  lastFour: true,
  createdAt: true,
} as const;

/**
 * `POST /api/v1/api-keys` (D3/D6/D7/D34). Bootstrap-only, so the caller is the
 * admin; the target `user_id` is explicit and must already exist. The plaintext
 * key is generated server-side, stored only as a hash, and returned exactly
 * once in this response.
 */
export function createApiKeyHandler(
  options: ApiKeyRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const input = parseCreateApiKeyInput(request.body);

      const user = await options.prisma.user.findUnique({
        where: { id: input.userId },
        select: { id: true },
      });

      // D18: a missing target user is a missing record, not a validation fault.
      if (user === null) {
        throw new AppError(404, "not_found", "User not found");
      }

      const generated = generateApiKey();
      const apiKey = await options.prisma.apiKey.create({
        data: {
          userId: user.id,
          keyHash: generated.keyHash,
          prefix: generated.prefix,
          lastFour: generated.lastFour,
        },
        select: API_KEY_PUBLIC_SELECT,
      });

      response
        .status(201)
        .json(toApiKeyWithSecretResponse(apiKey, generated.key));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `GET /api/v1/api-keys` (D6/D17/D34). Admin listing across every user; only
 * identification metadata is returned, never a hash or plaintext key. The D34
 * envelope is returned even when no keys exist.
 */
export function createApiKeyListHandler(
  options: ApiKeyRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const { limit, offset } = parseApiKeyListQuery(request.query);

      // D17: created_at DESC, id DESC keeps the ordering stable for ties.
      const [apiKeys, total] = await Promise.all([
        options.prisma.apiKey.findMany({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit,
          skip: offset,
          select: API_KEY_PUBLIC_SELECT,
        }),
        options.prisma.apiKey.count(),
      ]);

      response.status(200).json({
        data: apiKeys.map(toApiKeyResponse),
        pagination: { limit, offset, total },
      });
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `DELETE /api/v1/api-keys/:id` (D6/D16/D24/D34). Hard delete: the key row is
 * removed immediately, so any request still using it returns 401 on the next
 * call. Unknown, malformed, and already-deleted IDs follow D18 (404/400).
 */
export function createApiKeyDeleteHandler(
  options: ApiKeyRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const apiKeyId = parseApiKeyIdParam(request.params);
      const result = await options.prisma.apiKey.deleteMany({
        where: { id: apiKeyId },
      });

      if (result.count === 0) {
        throw new AppError(404, "not_found", "API key not found");
      }

      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}
