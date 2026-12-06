import type { Job } from "bullmq";

import type { PrismaClient } from "../generated/prisma/client.js";
import type { DeliveryJobData } from "../queue/delivery-queue.js";
import {
  classifyHttpStatus,
  type AttemptClassification,
} from "./classification.js";
import { sendDeliveryRequest } from "./delivery-request.js";

/** D26: five total attempts per delivery. Retry scheduling arrives in M2. */
export const MAX_DELIVERY_ATTEMPTS = 5;

export interface DeliveryProcessorOptions {
  prisma: PrismaClient;
  /** Override for tests; production always uses the 10-second default. */
  requestTimeoutMs?: number;
}

function readDeliveryId(job: Job<DeliveryJobData>): string {
  const deliveryId = job.data?.deliveryId;

  if (typeof deliveryId !== "string" || deliveryId.length === 0) {
    throw new Error("Delivery job is missing a deliveryId");
  }

  return deliveryId;
}

/**
 * M1.8 worker happy path:
 *   load delivery/event/endpoint -> POST the stored raw payload with the event
 *   ID header -> record one attempt -> set `success` or `failed`.
 *
 * The D15 atomic claim, retry scheduling, and the result-transaction lock are
 * M2. This slice deliberately records a single attempt and never reschedules;
 * a non-success result is terminal for M1 and becomes `retrying` in M2.
 */
export function createDeliveryProcessor(options: DeliveryProcessorOptions) {
  return async (job: Job<DeliveryJobData>): Promise<void> => {
    const deliveryId = readDeliveryId(job);

    const delivery = await options.prisma.delivery.findUnique({
      where: { id: deliveryId },
      select: {
        id: true,
        status: true,
        attemptCount: true,
        event: { select: { id: true, rawPayload: true } },
        endpoint: { select: { id: true, url: true } },
      },
    });

    // The event/delivery cascade may have removed the row, or a duplicate job
    // may arrive after a terminal transition. There is nothing left to do.
    if (delivery === null) {
      return;
    }

    if (delivery.status === "success" || delivery.status === "failed") {
      return;
    }

    if (delivery.attemptCount >= MAX_DELIVERY_ATTEMPTS) {
      return;
    }

    const result = await sendDeliveryRequest({
      url: delivery.endpoint.url,
      eventId: delivery.event.id,
      payload: delivery.event.rawPayload,
      ...(options.requestTimeoutMs === undefined
        ? {}
        : { timeoutMs: options.requestTimeoutMs }),
    });

    let statusCode: number | null = null;
    let responseBody: string | null = null;
    let error: string | null = null;
    let errorCode: string | null = null;
    let classification: AttemptClassification;

    if (result.kind === "response") {
      statusCode = result.statusCode;
      responseBody = result.responseBody;
      classification = classifyHttpStatus(result.statusCode);
    } else {
      error = result.message;
      errorCode = result.errorCode;
      classification = "retryable";
    }

    const nextStatus = classification === "success" ? "success" : "failed";

    // D15: the attempt number is assigned from the database in the result
    // transaction as attempt_count + 1, never from BullMQ's attempt counter.
    // M2 adds the claim token/lock that makes this safe across concurrent
    // workers; the queued jobId already collapses duplicate enqueues in M1.
    await options.prisma.$transaction(async (tx) => {
      const current = await tx.delivery.findUnique({
        where: { id: deliveryId },
        select: { status: true, attemptCount: true },
      });

      if (
        current === null ||
        current.status === "success" ||
        current.status === "failed" ||
        current.attemptCount >= MAX_DELIVERY_ATTEMPTS
      ) {
        return;
      }

      const attemptNumber = current.attemptCount + 1;

      await tx.deliveryAttempt.create({
        data: {
          deliveryId,
          attemptNumber,
          statusCode,
          responseBody,
          error,
          errorCode,
          classification,
        },
      });

      await tx.delivery.update({
        where: { id: deliveryId },
        data: { status: nextStatus, attemptCount: attemptNumber },
      });
    });
  };
}
