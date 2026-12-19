import { Redis } from "ioredis";
import type { Logger } from "pino";

import { defaultLogger } from "../logging/logger.js";

/**
 * Creates the Redis connection used by the API. `lazyConnect` keeps startup
 * explicit: the process only begins accepting traffic after `connect()` and
 * `ping()` succeed. Callers own the lifecycle and must close the client.
 */
export function createRedisClient(
  redisUrl: string,
  logger: Logger = defaultLogger,
): Redis {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
  });

  // ioredis emits `error` for failed connection attempts. Commands still
  // reject with the underlying error, so this listener only prevents an
  // unhandled EventEmitter error and records it as JSON (D19).
  redis.on("error", (error) => {
    logger.error({ err: error, component: "redis" }, "Redis client error");
  });

  return redis;
}

/**
 * Closes an ioredis client without masking a prior startup/shutdown failure.
 * `quit()` is preferred while connected; a broken connection is forced closed.
 */
export async function closeRedisClient(redis: Redis): Promise<void> {
  if (redis.status === "end") {
    return;
  }

  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}

/**
 * Startup readiness check for processes that do not own a long-lived ioredis
 * client (the worker role). It mirrors the API's `connect()` + `ping()` check
 * with `maxRetriesPerRequest: 1`, so an unreachable Redis rejects startup
 * instead of waiting forever on BullMQ's reconnect loop.
 */
export async function checkRedisConnection(
  redisUrl: string,
  logger: Logger = defaultLogger,
): Promise<void> {
  const redis = createRedisClient(redisUrl, logger);

  try {
    await redis.connect();
    await redis.ping();
  } finally {
    await closeRedisClient(redis);
  }
}
