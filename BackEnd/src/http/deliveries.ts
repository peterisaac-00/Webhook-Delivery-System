import type { RequestHandler } from "express";

import {
  parseDeliveryAttemptListQuery,
  parseDeliveryIdParam,
  parseDeliveryListQuery,
  toDeliveryAttemptResponse,
  toDeliveryResponse,
} from "../deliveries/read-delivery.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  requestLogger,
  setRequestLogContext,
} from "../logging/http.js";
import type { DeliveryEnqueuer } from "../queue/delivery-queue.js";
import { AppError } from "./errors.js";

export interface DeliveryRoutesOptions {
  prisma: PrismaClient;
  deliveryQueue: DeliveryEnqueuer;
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
 * `GET /api/v1/deliveries` (D7/D17/D34). The owner comes from the authenticated
 * key and must hold both the event and the endpoint. The only documented
 * filter is `status` (D17); an empty result still uses the D34 envelope.
 */
export function createDeliveryListHandler(
  options: DeliveryRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const { limit, offset, status } = parseDeliveryListQuery(request.query);
      const where = {
        event: { userId: request.auth.userId },
        endpoint: { userId: request.auth.userId },
        ...(status === undefined ? {} : { status }),
      };

      // D17: created_at DESC, id DESC keeps the ordering stable for ties.
      const [deliveries, total] = await Promise.all([
        options.prisma.delivery.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit,
          skip: offset,
          select: {
            id: true,
            eventId: true,
            endpointId: true,
            status: true,
            attemptCount: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        options.prisma.delivery.count({ where }),
      ]);

      response.status(200).json({
        data: deliveries.map(toDeliveryResponse),
        pagination: { limit, offset, total },
      });
    } catch (error) {
      next(error);
    }
  };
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
 * list order and accept the documented `limit`/`offset` window.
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
      const { limit, offset } = parseDeliveryAttemptListQuery(request.query);
      const delivery = await options.prisma.delivery.findFirst({
        where: deliveryOwnershipWhere(deliveryId, request.auth.userId),
        select: {
          id: true,
          attempts: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: limit,
            skip: offset,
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
          limit,
          offset,
          total: delivery._count.attempts,
        },
      });
    } catch (error) {
      next(error);
    }
  };
}

export interface RetryDeliveryResponse {
  delivery_id: string;
}

/**
 * `POST /api/v1/deliveries/:id/retry` (D7/D12/D34).
 *
 * Only a terminal `failed` delivery is eligible. A manual retry never mutates
 * the original row: it creates a new delivery for the same event/endpoint with
 * a fresh five-attempt cycle, so the failed delivery stays available for audit
 * (D9/D12/D15).
 */
export function createDeliveryRetryHandler(
  options: DeliveryRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      const deliveryId = parseDeliveryIdParam(request.params);
      const original = await options.prisma.delivery.findFirst({
        where: deliveryOwnershipWhere(deliveryId, request.auth.userId),
        select: {
          eventId: true,
          endpointId: true,
          status: true,
        },
      });

      if (original === null) {
        throw new AppError(404, "not_found", "Delivery not found");
      }

      if (original.status !== "failed") {
        throw new AppError(
          409,
          "conflict",
          "Only failed deliveries can be retried",
        );
      }

      const retry = await options.prisma.delivery.create({
        data: {
          eventId: original.eventId,
          endpointId: original.endpointId,
        },
        select: { id: true },
      });

      const log = requestLogger(request);
      setRequestLogContext(request, {
        event_id: original.eventId,
        delivery_id: retry.id,
      });

      // D15: the new pending row is committed before enqueue. If Redis is down
      // the sweeper recovers it, so the retry still returns the new ID.
      try {
        await options.deliveryQueue.enqueueDelivery(retry.id);
        log.info(
          {
            event_id: original.eventId,
            delivery_id: retry.id,
            job_id: retry.id,
            source_delivery_id: deliveryId,
          },
          "Manual retry delivery enqueued",
        );
      } catch (error) {
        // Intentionally ignored; the database remains the source of truth.
        log.warn(
          {
            event_id: original.eventId,
            delivery_id: retry.id,
            job_id: retry.id,
            source_delivery_id: deliveryId,
            err: error,
          },
          "Manual retry enqueue failed; sweeper will recover",
        );
      }

      response
        .status(201)
        .json({ delivery_id: retry.id } satisfies RetryDeliveryResponse);
    } catch (error) {
      next(error);
    }
  };
}
