import type { Logger } from "pino";

import type { AppConfig, ProcessRole } from "./config/env.js";
import { createPrismaClient } from "./db/client.js";
import {
  runShutdownSteps,
  runShutdownStepsConcurrently,
} from "./lifecycle.js";
import { defaultLogger } from "./logging/logger.js";
import { createDeliveryQueue } from "./queue/delivery-queue.js";
import { checkRedisConnection } from "./redis/client.js";
import { startServer, type RunningServer } from "./server.js";
import type { SsrfOptions } from "./security/ssrf.js";
import { startDeliverySweeper } from "./worker/delivery-sweeper.js";
import {
  startDeliveryWorker,
  type RunningDeliveryWorker,
} from "./worker/delivery-worker.js";

/**
 * D36: `main.ts` is the only entrypoint and `PROCESS_ROLE` decides which parts
 * this process runs. `all` shares one Prisma client between the API and worker.
 */
export interface RunningRuntime {
  role: ProcessRole;
  server?: RunningServer;
  worker?: RunningDeliveryWorker;
  close(): Promise<void>;
}

export interface StartRuntimeOptions {
  /** Test seam for deterministic SSRF resolution/classification. */
  ssrf?: SsrfOptions;
  /** D19 structured logger shared by API, worker, sweeper, queue, and Redis. */
  logger?: Logger;
}

async function startWorkerOnly(
  config: AppConfig,
  ssrf?: SsrfOptions,
  logger: Logger = defaultLogger,
): Promise<RunningRuntime> {
  const prisma = createPrismaClient(config.databaseUrl);
  const deliveryQueue = createDeliveryQueue(config.redisUrl, logger);

  try {
    // Fail fast when PostgreSQL is unreachable, matching the API's startup
    // contract.
    await prisma.$queryRaw`SELECT 1`;
    // BullMQ's Queue waits on its own reconnect loop indefinitely, so ping
    // Redis explicitly before relying on waitUntilReady (M5.4 fail-fast).
    await checkRedisConnection(config.redisUrl, logger);
    await deliveryQueue.waitUntilReady();

    const worker = await startDeliveryWorker({
      prisma,
      redisUrl: config.redisUrl,
      secretEncryptionKey: config.secretEncryptionKey,
      concurrency: config.workerConcurrency,
      logger,
      ...(ssrf === undefined ? {} : { ssrf }),
    });
    // D15: the worker role owns recovery, including recovery of jobs whose
    // enqueue never reached Redis.
    const sweeper = startDeliverySweeper({
      prisma,
      queue: deliveryQueue.queue,
      logger,
    });

    let closing: Promise<void> | undefined;

    return {
      role: config.processRole,
      worker,
      close() {
        closing ??= (async () => {
          let failure: { error: unknown } | undefined;

          try {
            // Drain active jobs and stop the recovery loop before removing the
            // PostgreSQL and BullMQ resources they depend on.
            await runShutdownStepsConcurrently([
              () => sweeper.close(),
              () => worker.close(),
            ]);
          } catch (error) {
            failure = { error };
          }

          try {
            await runShutdownSteps([
              () => deliveryQueue.close(),
              () => prisma.$disconnect(),
            ]);
          } catch (error) {
            failure ??= { error };
          }

          if (failure !== undefined) {
            throw failure.error;
          }
        })();
        return closing;
      },
    };
  } catch (error) {
    await runShutdownSteps([
      () => deliveryQueue.close(),
      () => prisma.$disconnect(),
    ]).catch(() => undefined);
    throw error;
  }
}

export async function startRuntime(
  config: AppConfig,
  options: StartRuntimeOptions = {},
): Promise<RunningRuntime> {
  const logger = options.logger ?? defaultLogger;

  if (config.processRole === "worker") {
    return startWorkerOnly(config, options.ssrf, logger);
  }

  const server = await startServer({
    config,
    logger,
    ...(options.ssrf === undefined ? {} : { ssrf: options.ssrf }),
  });

  if (config.processRole === "api") {
    return {
      role: config.processRole,
      server,
      close: () => server.close(),
    };
  }

  try {
    const worker = await startDeliveryWorker({
      prisma: server.prisma,
      redisUrl: config.redisUrl,
      secretEncryptionKey: config.secretEncryptionKey,
      concurrency: config.workerConcurrency,
      logger,
      ...(options.ssrf === undefined ? {} : { ssrf: options.ssrf }),
    });
    const sweeper = startDeliverySweeper({
      prisma: server.prisma,
      queue: server.deliveryQueue.queue,
      logger,
    });

    let closing: Promise<void> | undefined;

    return {
      role: config.processRole,
      server,
      worker,
      close() {
        closing ??= (async () => {
          let failure: { error: unknown } | undefined;

          try {
            // Stop accepting HTTP, stop fetching jobs, and stop sweeping at the
            // same time. In-flight HTTP requests and active jobs drain before
            // the shared queue/Redis/Prisma resources are closed below.
            await runShutdownStepsConcurrently([
              () => server.stopHttp(),
              () => worker.close(),
              () => sweeper.close(),
            ]);
          } catch (error) {
            failure = { error };
          }

          try {
            // Idempotently reuses the already-started HTTP drain, then closes
            // the queue, Redis, and Prisma.
            await server.close();
          } catch (error) {
            failure ??= { error };
          }

          if (failure !== undefined) {
            throw failure.error;
          }
        })();
        return closing;
      },
    };
  } catch (error) {
    await server.close().catch(() => undefined);
    throw error;
  }
}
