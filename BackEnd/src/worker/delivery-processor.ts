import { DelayedError, type Job } from "bullmq";

import type { PrismaClient } from "../generated/prisma/client.js";
import type { DeliveryJobData } from "../queue/delivery-queue.js";
import {
  classifyHttpStatus,
  type AttemptClassification,
} from "./classification.js";
import { sendDeliveryRequest } from "./delivery-request.js";
import {
  computeRetryDelayMs,
  MAX_DELIVERY_ATTEMPTS,
} from "./retry-policy.js";

export { MAX_DELIVERY_ATTEMPTS } from "./retry-policy.js";

export interface DeliveryProcessorOptions {
  prisma: PrismaClient;
  /** Override for tests; production always uses the 10-second default. */
  requestTimeoutMs?: number;
  /** Override for tests; production uses Math.random for full jitter (D26). */
  retryRandom?: () => number;
}

interface RetryOutcome {
  nextAttemptAt: Date;
}

function readDeliveryId(job: Job<DeliveryJobData>): string {
  const deliveryId = job.data?.deliveryId;

  if (typeof deliveryId !== "string" || deliveryId.length === 0) {
    throw new Error("Delivery job is missing a deliveryId");
  }

  return deliveryId;
}

/**
 * M2.1 retry scheduler:
 *   load delivery/event/endpoint -> POST the stored raw payload -> record the
 *   attempt -> set `success`, `retrying`, or `failed` -> move the same BullMQ
 *   job to delayed when a retry follows.
 *
 * One job represents one delivery for its whole life (D15); a retry never adds
 * a second job. The D15 atomic claim and result lock arrive in M2.2, so this
 * slice still relies on the deterministic `jobId` to collapse duplicate
 * enqueues.
 */
export function createDeliveryProcessor(options: DeliveryProcessorOptions) {
  return async (
    job: Job<DeliveryJobData>,
    workerToken?: string,
  ): Promise<void> => {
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

    // D15: the attempt number is assigned from the database in the result
    // transaction as attempt_count + 1, never from BullMQ's attempt counter.
    // The transaction also decides whether the delivery retries, so the status
    // and `next_attempt_at` always describe the attempt just recorded.
    const retryOutcome = await options.prisma.$transaction(
      async (tx): Promise<RetryOutcome | null> => {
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
          return null;
        }

        const attemptNumber = current.attemptCount + 1;
        const willRetry =
          classification === "retryable" &&
          attemptNumber < MAX_DELIVERY_ATTEMPTS;
        const retryDelayMs = willRetry
          ? computeRetryDelayMs(attemptNumber, options.retryRandom)
          : null;
        const nextAttemptAt =
          retryDelayMs === null ? null : new Date(Date.now() + retryDelayMs);
        const nextStatus =
          classification === "success"
            ? "success"
            : willRetry
              ? "retrying"
              : "failed";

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
          data: {
            status: nextStatus,
            attemptCount: attemptNumber,
            nextAttemptAt,
          },
        });

        return nextAttemptAt === null ? null : { nextAttemptAt };
      },
    );

    if (retryOutcome === null) {
      return;
    }

    // D15: keep the same job and let BullMQ own the delay. The database commit
    // above already records `next_attempt_at`, so a crash before this move is
    // still recoverable by the M2.4 sweeper.
    const token = job.token ?? workerToken;

    if (token === undefined) {
      throw new Error(`Delivery job ${job.id} has no worker token`);
    }

    await job.moveToDelayed(retryOutcome.nextAttemptAt.getTime(), token);
    throw new DelayedError();
  };
}
