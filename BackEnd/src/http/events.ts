import type { RequestHandler } from "express";

import { parseCreateEventInput } from "../events/create-event.js";
import { extractJsonMemberRawValue } from "../events/raw-payload.js";
import {
  parseEventIdParam,
  parseEventListQuery,
  toEventResponse,
} from "../events/read-event.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  requestLogger,
  setRequestLogContext,
} from "../logging/http.js";
import type { DeliveryEnqueuer } from "../queue/delivery-queue.js";
import { AppError } from "./errors.js";

export interface EventRoutesOptions {
  prisma: PrismaClient;
  deliveryQueue: DeliveryEnqueuer;
}

export interface CreateEventResponse {
  event_id: string;
  delivery_count: number;
}

/**
 * `GET /api/v1/events` (D7/D17/D34). The owner comes from the authenticated
 * key, never from the query string, and the D34 list envelope is returned even
 * when the user has no events.
 */
export function createEventListHandler(
  options: EventRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(
          401,
          "unauthorized",
          "Missing or invalid credentials",
        );
      }

      const { limit, offset } = parseEventListQuery(request.query);
      const where = { userId: request.auth.userId };

      // D17: created_at DESC, id DESC keeps the ordering stable for ties.
      const [events, total] = await Promise.all([
        options.prisma.event.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit,
          skip: offset,
          select: {
            id: true,
            type: true,
            payload: true,
            createdAt: true,
          },
        }),
        options.prisma.event.count({ where }),
      ]);

      response.status(200).json({
        data: events.map(toEventResponse),
        pagination: { limit, offset, total },
      });
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `GET /api/v1/events/:id` (D7/D18/D34). An event that exists but belongs to
 * another user is indistinguishable from a missing one and returns 404.
 */
export function createEventDetailHandler(
  options: EventRoutesOptions,
): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(
          401,
          "unauthorized",
          "Missing or invalid credentials",
        );
      }

      const eventId = parseEventIdParam(request.params);
      const event = await options.prisma.event.findFirst({
        where: { id: eventId, userId: request.auth.userId },
        select: {
          id: true,
          type: true,
          payload: true,
          createdAt: true,
        },
      });

      if (event === null) {
        throw new AppError(404, "not_found", "Event not found");
      }

      response.status(200).json(toEventResponse(event));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * `POST /api/v1/events` (D8/D9/D15/D28/D29).
 *
 * Fan-out targets active, non-deleted endpoints owned by the authenticated user
 * whose `event_types` contains the event type. The event and its deliveries
 * commit together before any enqueue, and a queue failure must not fail
 * ingestion: the delivery rows and the sweeper remain the source of truth.
 */
export function createEventHandler(options: EventRoutesOptions): RequestHandler {
  return async (request, response, next) => {
    try {
      if (request.auth === undefined) {
        throw new AppError(401, "unauthorized", "Missing or invalid credentials");
      }

      if (!request.is("application/json")) {
        throw new AppError(
          415,
          "unsupported_media_type",
          "Unsupported request media type",
        );
      }

      const input = parseCreateEventInput(request.body);

      const rawPayload =
        request.rawBody === undefined
          ? undefined
          : extractJsonMemberRawValue(
              request.rawBody.toString("utf8"),
              "payload",
            );

      if (rawPayload === undefined) {
        throw new AppError(
          400,
          "validation_error",
          "Request body could not be read",
        );
      }

      const endpoints = await options.prisma.endpoint.findMany({
        where: {
          userId: request.auth.userId,
          isActive: true,
          deletedAt: null,
          eventTypes: { has: input.type },
        },
        select: { id: true },
      });

      // A nested create commits the event and every pending delivery in one
      // transaction, so enqueue runs only after the rows exist (D9/D15).
      const event = await options.prisma.event.create({
        data: {
          userId: request.auth.userId,
          type: input.type,
          payload: input.payload as Prisma.InputJsonValue,
          rawPayload,
          deliveries: {
            create: endpoints.map((endpoint) => ({ endpointId: endpoint.id })),
          },
        },
        select: {
          id: true,
          deliveries: { select: { id: true } },
        },
      });

      const log = requestLogger(request);
      setRequestLogContext(request, {
        event_id: event.id,
        delivery_count: event.deliveries.length,
      });
      log.info(
        { event_id: event.id, delivery_count: event.deliveries.length },
        "Event ingested",
      );

      // D15: enqueue failures do not fail ingestion. The committed delivery row
      // is recovered by the sweeper (M2) or manual retry.
      await Promise.all(
        event.deliveries.map(async (delivery) => {
          try {
            await options.deliveryQueue.enqueueDelivery(delivery.id);
            log.info(
              {
                event_id: event.id,
                delivery_id: delivery.id,
                job_id: delivery.id,
              },
              "Delivery enqueued",
            );
          } catch (error) {
            // Intentionally ignored; the database remains the source of truth.
            // The failure is logged so the sweeper recovery is traceable.
            log.warn(
              {
                event_id: event.id,
                delivery_id: delivery.id,
                job_id: delivery.id,
                err: error,
              },
              "Delivery enqueue failed; sweeper will recover",
            );
          }
        }),
      );

      response.status(202).json({
        event_id: event.id,
        delivery_count: event.deliveries.length,
      } satisfies CreateEventResponse);
    } catch (error) {
      next(error);
    }
  };
}
