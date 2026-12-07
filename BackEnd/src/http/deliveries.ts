import type { RequestHandler } from "express";

import {
  ATTEMPTS_DEFAULT_LIMIT,
  ATTEMPTS_DEFAULT_OFFSET,
  parseDeliveryIdParam,
  toDeliveryAttemptResponse,
  toDeliveryResponse,
} from "../deliveries/read-delivery.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { AppError } from "./errors.js";

export interface DeliveryRoutesOptions {
  prisma: PrismaClient;
}

/**
 * Delivery reads are owner-scoped through the event and the endpoint (D7). A
 * delivery that exists but belongs to another user is indistinguishable from a
 * missing one and returns 404 (D18).
 */
function deliveryOwnershipWhere(id: string, userId: string) {
  return {
    id,
    event: { userId },
    endpoint: { userId },
  } as const;
}

/**
 * `GET /api/v1/deliveries/:id` (D7/D34). This is the minimal read required by
 * M2.3 to inspect a terminal `failed` delivery; the full list, filters, and
 * pagination arrive in M4.2.
 */
export function createDeliveryDetailHandler(
  options: DeliveryRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const deliveryId = parseDeliveryIdParam(request.params);
      const delivery = await options.prisma.delivery.findFirst({
        where: deliveryOwnershipWhere(deliveryId, request.auth.userId),
        select: {
          id: true,
          eventId: true,
          endpointId: true,
          status: true,
          attemptCount: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (delivery === null) {
        throw new AppError(404, "not_found", "Delivery not found");
      }

      response.status(200).json(toDeliveryResponse(delivery));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `GET /api/v1/deliveries/:id/attempts` (D7/D17/D34). Attempts follow the D17
 * list order; the response uses the D34 list envelope with the default window
 * until M4.2 adds query parsing.
 */
export function createDeliveryAttemptsHandler(
  options: DeliveryRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const deliveryId = parseDeliveryIdParam(request.params);
      const delivery = await options.prisma.delivery.findFirst({
        where: deliveryOwnershipWhere(deliveryId, request.auth.userId),
        select: {
          id: true,
          attempts: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: ATTEMPTS_DEFAULT_LIMIT,
            skip: ATTEMPTS_DEFAULT_OFFSET,
            select: {
              id: true,
              deliveryId: true,
              attemptNumber: true,
              statusCode: true,
              responseBody: true,
              error: true,
              classification: true,
              createdAt: true,
            },
          },
          _count: { select: { attempts: true } },
        },
      });

      if (delivery === null) {
        throw new AppError(404, "not_found", "Delivery not found");
      }

      response.status(200).json({
        data: delivery.attempts.map(toDeliveryAttemptResponse),
        pagination: {
          limit: ATTEMPTS_DEFAULT_LIMIT,
          offset: ATTEMPTS_DEFAULT_OFFSET,
          total: delivery._count.attempts,
        },
      });
    } catch (error) {
      next(error);
    }
  };
}
