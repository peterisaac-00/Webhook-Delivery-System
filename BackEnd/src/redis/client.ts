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
