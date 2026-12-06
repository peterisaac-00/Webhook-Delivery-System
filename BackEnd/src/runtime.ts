import type { AppConfig, ProcessRole } from "./config/env.js";
import { createPrismaClient } from "./db/client.js";
import { startServer, type RunningServer } from "./server.js";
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

async function startWorkerOnly(
  config: AppConfig,
): Promise<RunningRuntime> {
  const prisma = createPrismaClient(config.databaseUrl);

  try {
    // Fail fast when PostgreSQL is unreachable, matching the API's startup
    // contract. The worker's Redis readiness is checked by BullMQ below.
    await prisma.$queryRaw`SELECT 1`;

    const worker = await startDeliveryWorker({
      prisma,
      redisUrl: config.redisUrl,
      concurrency: config.workerConcurrency,
    });

    return {
      role: config.processRole,
      worker,
      async close() {
        try {
          await worker.close();
        } finally {
          await prisma.$disconnect();
        }
      },
    };
  } catch (error) {
    await prisma.$disconnect().catch(() => undefined);
    throw error;
  }
}

export async function startRuntime(config: AppConfig): Promise<RunningRuntime> {
  if (config.processRole === "worker") {
    return startWorkerOnly(config);
  }

  const server = await startServer({ config });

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
      concurrency: config.workerConcurrency,
    });

    return {
      role: config.processRole,
      server,
      worker,
      async close() {
        try {
          await worker.close();
        } finally {
          await server.close();
        }
      },
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}
