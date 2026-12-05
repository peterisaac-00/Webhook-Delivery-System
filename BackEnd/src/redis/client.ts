import { Redis } from "ioredis";

/**
 * Creates the Redis connection used by the API. `lazyConnect` keeps startup
 * explicit: the process only begins accepting traffic after `connect()` and
 * `ping()` succeed. Callers own the lifecycle and must close the client.
 */
export function createRedisClient(redisUrl: string): Redis {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
  });

  // ioredis emits `error` for failed connection attempts. Commands still
  // reject with the underlying error, so this listener only prevents an
  // unhandled EventEmitter error; structured logging arrives in M5.1.
  redis.on("error", () => undefined);

  return redis;
}
