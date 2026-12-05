import type { Request, RequestHandler } from "express";

import { API_KEY_MARKER, hashApiKey } from "../auth/api-key.js";
import { verifyBootstrapApiKey } from "../auth/bootstrap-key.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "./errors.js";

/**
 * Identity derived from a verified user API key (D7). Route handlers must use
 * this value as the owner; a user-supplied `user_id` is never trusted.
 */
export interface AuthenticatedUser {
  userId: string;
  apiKeyId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
    }
  }
}

export interface AuthOptions {
  prisma: PrismaClient;
  /** Env-only admin credential (D6). Never persisted. */
  bootstrapApiKey: string;
}

const RANDOM_PART_LENGTH = 43;

function unauthorized(): AppError {
  return new AppError(401, "unauthorized", "Missing or invalid credentials");
}

function forbidden(): AppError {
  return new AppError(
    403,
    "forbidden",
    "This credential type is not allowed on this route",
  );
}

/**
 * Reads a single bearer token. Duplicate or malformed `Authorization` headers
 * are treated as missing credentials rather than guessed at.
 */
function readBearerToken(request: Request): string | undefined {
  const header = request.get("authorization");

  if (header === undefined) {
    return undefined;
  }

  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

/**
 * Reads `X-Bootstrap-Key` (D6). The header is separate from `Authorization` so
 * user and admin credentials cannot be confused.
 */
function readBootstrapHeader(request: Request): string | undefined {
  const header = request.get("x-bootstrap-key")?.trim();
  return header === "" ? undefined : header;
}

/**
 * Matches the documented key shape before hitting the database. A malformed
 * key can never be a stored key (D3).
 */
function hasUserKeyShape(value: string): boolean {
  if (!value.startsWith(API_KEY_MARKER)) {
    return false;
  }

  return /^[A-Za-z0-9_-]+$/.test(value.slice(API_KEY_MARKER.length)) &&
    value.length === API_KEY_MARKER.length + RANDOM_PART_LENGTH;
}

async function findUserKey(
  prisma: PrismaClient,
  candidate: string,
): Promise<{ id: string; userId: string } | null> {
  if (!hasUserKeyShape(candidate)) {
    return null;
  }

  return prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(candidate) },
    select: { id: true, userId: true },
  });
}

/**
 * Authenticates user-facing routes with `Authorization: Bearer <user-key>`
 * (D6). The owning user is derived from the stored key, never from the request
 * body. A bootstrap key presented here is a valid credential type on the wrong
 * route and receives 403 (D18).
 */
export function createUserAuthMiddleware(options: AuthOptions): RequestHandler {
  const { prisma, bootstrapApiKey } = options;

  return async (request, _response, next) => {
    try {
      const token = readBearerToken(request);

      if (token === undefined) {
        throw unauthorized();
      }

      if (verifyBootstrapApiKey(token, bootstrapApiKey)) {
        throw forbidden();
      }

      const apiKey = await findUserKey(prisma, token);

      if (apiKey === null) {
        throw unauthorized();
      }

      request.auth = { userId: apiKey.userId, apiKeyId: apiKey.id };
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Authenticates `/api/v1/api-keys` with `X-Bootstrap-Key` (D6). A user key sent
 * through either header is a valid credential type on an admin route and gets
 * 403 (D18); missing, malformed, or unknown credentials get 401.
 */
export function createBootstrapAuthMiddleware(
  options: AuthOptions,
): RequestHandler {
  const { prisma, bootstrapApiKey } = options;

  return async (request, _response, next) => {
    try {
      const headerKey = readBootstrapHeader(request);

      if (
        headerKey !== undefined &&
        verifyBootstrapApiKey(headerKey, bootstrapApiKey)
      ) {
        next();
        return;
      }

      // A valid user key in either header proves the caller used the wrong
      // credential type for this route, which D18 maps to 403.
      for (const candidate of [headerKey, readBearerToken(request)]) {
        if (
          candidate !== undefined &&
          (await findUserKey(prisma, candidate)) !== null
        ) {
          throw forbidden();
        }
      }

      throw unauthorized();
    } catch (error) {
      next(error);
    }
  };
}
