import type { RequestHandler } from "express";

import { parseCreateEventInput } from "../events/create-event.js";
import { extractJsonMemberRawValue } from "../events/raw-payload.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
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

      // D15: enqueue failures do not fail ingestion. The committed delivery row
      // is recovered by the sweeper (M2) or manual retry.
      await Promise.all(
        event.deliveries.map(async (delivery) => {
          try {
            await options.deliveryQueue.enqueueDelivery(delivery.id);
          } catch {
            // Intentionally ignored; the database remains the source of truth.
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
