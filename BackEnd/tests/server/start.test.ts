import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/env";
import { startServer } from "../../src/server";
import { testDatabaseUrl, testRedisUrl } from "../setup/env";

function testConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    DATABASE_URL: testDatabaseUrl,
    REDIS_URL: testRedisUrl,
    SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PORT: "0",
    ...overrides,
  });
}

describe("startServer", () => {
  it("connects to PostgreSQL and Redis before listening", async () => {
    const running = await startServer({ config: testConfig() });

    try {
      expect(running.port).toBeGreaterThan(0);
      expect(await running.redis.ping()).toBe("PONG");
      await expect(running.prisma.$queryRaw`SELECT 1`).resolves.toBeDefined();

      const response = await fetch(
        `http://127.0.0.1:${running.port}/api/v1/does-not-exist`,
      );

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: {
          code: "not_found",
          message: "Route not found: GET /api/v1/does-not-exist",
        },
      });
    } finally {
      await running.close();
    }
  });

  it("can be closed more than once", async () => {
    const running = await startServer({ config: testConfig() });

    await running.close();
    await expect(running.close()).resolves.toBeUndefined();
  });

  it("fails startup when Redis is unreachable", async () => {
    const config = testConfig({ REDIS_URL: "redis://127.0.0.1:1" });

    await expect(startServer({ config })).rejects.toThrow();
  });
});
