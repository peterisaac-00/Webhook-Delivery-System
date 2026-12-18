import { randomUUID } from "node:crypto";

import { DelayedError, type Job } from "bullmq";
import type { Logger } from "pino";

import { decryptSigningSecret } from "../endpoints/signing-secret.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { defaultLogger } from "../logging/logger.js";
import type { DeliveryJobData } from "../queue/delivery-queue.js";
import type { SsrfOptions } from "../security/ssrf.js";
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

/** D15: the claim lease is fixed and never renewed. */
export const DELIVERY_CLAIM_LEASE_SECONDS = 30;

export interface DeliveryProcessorOptions {
  prisma: PrismaClient;
  /** D4: AES-256-GCM master key. Only the worker decrypts or signs with it. */
  secretEncryptionKey: Buffer;
  /** Override for tests; production always uses the 10-second default. */
  requestTimeoutMs?: number;
  /** Override for tests; production uses Math.random for full jitter (D26). */
  retryRandom?: () => number;
  /** Test seam for deterministic resolution/classification. */
  ssrf?: SsrfOptions;
  /** D19 structured logger; worker injects the process logger. */
  logger?: Logger;
}

interface ClaimedDeliveryRow {
  id: string;
}

interface UnclaimedDeliveryRow {
  status: string;
  attempt_count: number;
  claim_live: boolean;
  next_in_future: boolean;
  next_attempt_at: Date | null;
}

interface LockedDeliveryRow {
  attempt_count: number;
  claim_token: string | null;
}

interface RecordedDeliveryResult {
  attemptId: string;
  attemptNumber: number;
  nextStatus: "success" | "retrying" | "failed";
  nextAttemptAt: Date | null;
  retryDelayMs: number | null;
}

function readDeliveryId(job: Job<DeliveryJobData>): string {
  const deliveryId = job.data?.deliveryId;

  if (typeof deliveryId !== "string" || deliveryId.length === 0) {
    throw new Error("Delivery job is missing a deliveryId");
  }

  return deliveryId;
}

/**
 * D15: claim with one atomic UPDATE. It only succeeds for a pending/retrying
 * delivery with attempts left whose backoff is due and whose previous claim is
 * absent or expired. A successful claim never changes the delivery status.
 */
async function tryClaimDelivery(
  prisma: PrismaClient,
  deliveryId: string,
  claimToken: string,
): Promise<boolean> {
  const rows = await prisma.$queryRaw<ClaimedDeliveryRow[]>`
    UPDATE "deliveries"
    SET "claim_token" = ${claimToken},
        "claim_expires_at" = now() + (${DELIVERY_CLAIM_LEASE_SECONDS} * interval '1 second'),
        "updated_at" = now()
    WHERE "id" = ${deliveryId}::uuid
      AND "status" IN ('pending', 'retrying')
      AND "attempt_count" < ${MAX_DELIVERY_ATTEMPTS}
      AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
      AND ("claim_token" IS NULL OR "claim_expires_at" < now())
    RETURNING "id"
  `;

  return rows.length === 1;
}

/**
 * A failed claim may mean another worker owns the delivery, the delivery is
 * terminal/exhausted, or only that the jittered backoff is not due yet. D15
 * requires delaying the job only for the last case.
 */
async function deferUnclaimedDelivery(
  prisma: PrismaClient,
  job: Job<DeliveryJobData>,
  workerToken: string | undefined,
  deliveryId: string,
): Promise<void> {
  const rows = await prisma.$queryRaw<UnclaimedDeliveryRow[]>`
    SELECT "status",
           "attempt_count",
           ("claim_token" IS NOT NULL AND "claim_expires_at" > now()) AS "claim_live",
           ("next_attempt_at" IS NOT NULL AND "next_attempt_at" > now()) AS "next_in_future",
           "next_attempt_at"
    FROM "deliveries"
    WHERE "id" = ${deliveryId}::uuid
  `;

  const current = rows[0];

  if (current === undefined || current.claim_live) {
    return;
  }

  if (
    (current.status === "pending" || current.status === "retrying") &&
    current.attempt_count < MAX_DELIVERY_ATTEMPTS &&
    current.next_in_future &&
    current.next_attempt_at !== null
  ) {
    await moveJobToDelayed(job, workerToken, current.next_attempt_at.getTime());
  }
}

async function moveJobToDelayed(
  job: Job<DeliveryJobData>,
  workerToken: string | undefined,
  timestamp: number,
): Promise<never> {
  const token = job.token ?? workerToken;

  if (token === undefined) {
    throw new Error(`Delivery job ${job.id} has no worker token`);
  }

  await job.moveToDelayed(timestamp, token);
  throw new DelayedError();
}

/**
 * M2.2 status machine:
 *   claim atomically -> load event/endpoint -> POST -> lock and verify the claim
 *   -> insert one attempt -> commit the next status.
 *
 * The database source of truth (D15) means a worker that loses the claim sends
 * nothing, and a worker whose lease expired during the request discards the
 * result instead of overwriting the new owner's work.
 */
export function createDeliveryProcessor(options: DeliveryProcessorOptions) {
  const logger = options.logger ?? defaultLogger;

  return async (
    job: Job<DeliveryJobData>,
    workerToken?: string,
  ): Promise<void> => {
    const deliveryId = readDeliveryId(job);
    const jobLog = logger.child({
      job_id: typeof job.id === "string" ? job.id : deliveryId,
      delivery_id: deliveryId,
    });
    const claimToken = randomUUID();

    if (!(await tryClaimDelivery(options.prisma, deliveryId, claimToken))) {
      await deferUnclaimedDelivery(
        options.prisma,
        job,
        workerToken,
        deliveryId,
      );
      jobLog.info("Delivery claim not acquired; job skipped or re-delayed");
      return;
    }

    const delivery = await options.prisma.delivery.findUnique({
      where: { id: deliveryId },
      select: {
        event: { select: { id: true, rawPayload: true } },
        endpoint: {
          select: { url: true, signingSecretCiphertext: true },
        },
      },
    });

    // The event/delivery cascade may have removed the row after the claim.
    if (delivery === null) {
      jobLog.warn("Delivery disappeared after claim");
      return;
    }

    const deliveryLog = jobLog.child({ event_id: delivery.event.id });
    deliveryLog.info("Delivery claimed");

    // D4/D13: decryption happens only here, inside the worker, immediately
    // before signing. The plaintext never leaves this scope and is never logged.
    const signingSecret = decryptSigningSecret(
      delivery.endpoint.signingSecretCiphertext,
      options.secretEncryptionKey,
    );

    const result = await sendDeliveryRequest({
      url: delivery.endpoint.url,
      eventId: delivery.event.id,
      payload: delivery.event.rawPayload,
      signingSecret,
      ...(options.requestTimeoutMs === undefined
        ? {}
        : { timeoutMs: options.requestTimeoutMs }),
      ...(options.ssrf === undefined ? {} : { ssrf: options.ssrf }),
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
      // D27/D31: an SSRF rejection is terminal; DNS/network failures retry.
      classification = result.errorCode === "ssrf_blocked" ? "terminal" : "retryable";
    }

    // D15: lock the row, verify this worker still owns the claim, then assign
    // the attempt number from the database as attempt_count + 1. The attempt and
    // the next status commit together, and the claim is cleared with them.
    const recorded = await options.prisma.$transaction(
      async (tx): Promise<RecordedDeliveryResult | null> => {
        const rows = await tx.$queryRaw<LockedDeliveryRow[]>`
          SELECT "attempt_count", "claim_token"
          FROM "deliveries"
          WHERE "id" = ${deliveryId}::uuid
          FOR UPDATE
        `;

        const current = rows[0];

        if (
          current === undefined ||
          current.claim_token !== claimToken ||
          current.attempt_count >= MAX_DELIVERY_ATTEMPTS
        ) {
          return null;
        }

        const attemptNumber = current.attempt_count + 1;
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

        const attempt = await tx.deliveryAttempt.create({
          data: {
            deliveryId,
            attemptNumber,
            statusCode,
            responseBody,
            error,
            errorCode,
            classification,
          },
          select: { id: true },
        });

        await tx.delivery.update({
          where: { id: deliveryId },
          data: {
            status: nextStatus,
            attemptCount: attemptNumber,
            nextAttemptAt,
            claimToken: null,
            claimExpiresAt: null,
          },
        });

        return {
          attemptId: attempt.id,
          attemptNumber,
          nextStatus,
          nextAttemptAt,
          retryDelayMs,
        };
      },
    );

    if (recorded === null) {
      deliveryLog.warn("Delivery result discarded; claim lost or terminal");
      return;
    }

    const resultFields = {
      attempt_id: recorded.attemptId,
      attempt_number: recorded.attemptNumber,
      delivery_status: recorded.nextStatus,
      classification,
      status_code: statusCode,
      error_code: errorCode,
      retry_delay_ms: recorded.retryDelayMs,
      next_attempt_at: recorded.nextAttemptAt?.toISOString() ?? null,
    };

    if (recorded.nextStatus === "success") {
      deliveryLog.info(resultFields, "Delivery succeeded");
    } else if (recorded.nextStatus === "retrying") {
      deliveryLog.info(resultFields, "Delivery retry scheduled");
    } else {
      deliveryLog.warn(resultFields, "Delivery failed");
    }

    if (recorded.nextAttemptAt !== null) {
      // D15: the result is committed before the job moves; a crash between the
      // two is recovered by the M2.4 sweeper from `next_attempt_at`.
      await moveJobToDelayed(
        job,
        workerToken,
        recorded.nextAttemptAt.getTime(),
      );
    }
  };
}
