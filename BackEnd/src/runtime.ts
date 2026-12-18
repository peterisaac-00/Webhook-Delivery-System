import type { Logger } from "pino";

import type { AppConfig, ProcessRole } from "./config/env.js";
import { createPrismaClient } from "./db/client.js";
import { defaultLogger } from "./logging/logger.js";
import { createDeliveryQueue } from "./queue/delivery-queue.js";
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
    // contract. The worker's Redis readiness is checked by BullMQ below.
    await prisma.$queryRaw`SELECT 1`;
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

    return {
      role: config.processRole,
      worker,
      async close() {
        try {
          await sweeper.close();
        } finally {
          try {
            await worker.close();
          } finally {
            try {
              await deliveryQueue.close();
            } finally {
              await prisma.$disconnect();
            }
          }
        }
      },
    };
  } catch (error) {
    await deliveryQueue.close().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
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

    return {
      role: config.processRole,
      server,
      worker,
      async close() {
        try {
          await sweeper.close();
        } finally {
          try {
            await worker.close();
          } finally {
            await server.close();
          }
        }
      },
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}
