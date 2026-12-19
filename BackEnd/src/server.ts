import type { Server } from "node:http";

import type { Express, Router } from "express";
import type { Redis } from "ioredis";
import type { Logger } from "pino";

import type { AppConfig } from "./config/env.js";
import { createPrismaClient } from "./db/client.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { createApp } from "./http/app.js";
import { runShutdownSteps } from "./lifecycle.js";
import { defaultLogger } from "./logging/logger.js";
import {
  createDeliveryQueue,
  type DeliveryQueue,
} from "./queue/delivery-queue.js";
import { createRedisClient } from "./redis/client.js";
import type { SsrfOptions } from "./security/ssrf.js";

export interface StartServerOptions {
  config: AppConfig;
  /** Test seam for deterministic SSRF resolution/classification. */
  ssrf?: SsrfOptions;
  /** Test seam for routes mounted before the API router (see `createApp`). */
  routes?: Router;
  /** D19 structured logger shared by HTTP, queue, and Redis errors. */
  logger?: Logger;
}

export interface RunningServer {
  app: Express;
  server: Server;
  prisma: PrismaClient;
  redis: Redis;
  deliveryQueue: DeliveryQueue;
  /** Actual bound port; differs from config when `PORT=0`. */
  port: number;
  /**
   * Stops accepting new connections and resolves once in-flight HTTP requests
   * have finished, without closing shared queue/Redis/Prisma resources. Safe
   * to call repeatedly and concurrently.
   */
  stopHttp(): Promise<void>;
  /**
   * Idempotent full close: stops HTTP, waits for in-flight requests, then
   * closes the BullMQ queue, ioredis client, and Prisma client.
   */
  close(): Promise<void>;
}

function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port);

    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };

    const onListening = () => {
      server.off("error", onError);
      resolve(server);
    };

    server.once("error", onError);
    server.once("listening", onListening);
  });
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
    // Node stops accepting new connections immediately, but idle keep-alive
    // sockets can otherwise hold the close callback open.
    server.closeIdleConnections();
  });
}

async function closeRedis(redis: Redis): Promise<void> {
  if (redis.status === "end") {
    return;
  }

  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}

function boundPort(server: Server): number {
  const address = server.address();

  if (typeof address !== "object" || address === null) {
    throw new Error("HTTP server did not expose a TCP address");
  }

  return address.port;
}

/**
 * Validates the runtime dependencies, then starts the HTTP server. A failed
 * PostgreSQL ping or Redis ping aborts startup so the process never reports
 * healthy while a dependency is unreachable.
 */
export async function startServer(
  options: StartServerOptions,
): Promise<RunningServer> {
  const logger = options.logger ?? defaultLogger;
  const prisma = createPrismaClient(options.config.databaseUrl);
  const redis = createRedisClient(options.config.redisUrl, logger);
  const deliveryQueue = createDeliveryQueue(options.config.redisUrl, logger);

  try {
    await prisma.$queryRaw`SELECT 1`;
    await redis.connect();
    await redis.ping();

    await deliveryQueue.waitUntilReady();

    const app = createApp({
      logger,
      ...(options.routes === undefined ? {} : { routes: options.routes }),
      api: {
        prisma,
        bootstrapApiKey: options.config.bootstrapApiKey,
        secretEncryptionKey: options.config.secretEncryptionKey,
        allowInsecureHttp: options.config.allowInsecureHttp,
        deliveryQueue,
        ...(options.ssrf === undefined ? {} : { ssrf: options.ssrf }),
      },
    });
    const server = await listen(app, options.config.port);

    let httpStopped: Promise<void> | undefined;
    let closing: Promise<void> | undefined;

    const stopHttp = (): Promise<void> => {
      httpStopped ??= closeServer(server);
      return httpStopped;
    };

    return {
      app,
      server,
      prisma,
      redis,
      deliveryQueue,
      port: boundPort(server),
      stopHttp,
      close() {
        closing ??= runShutdownSteps([
          stopHttp,
          () => deliveryQueue.close(),
          () => closeRedis(redis),
          () => prisma.$disconnect(),
        ]);
        return closing;
      },
    };
  } catch (error) {
    await runShutdownSteps([
      () => deliveryQueue.close(),
      () => closeRedis(redis),
      () => prisma.$disconnect(),
    ]).catch(() => undefined);
    throw error;
  }
}
