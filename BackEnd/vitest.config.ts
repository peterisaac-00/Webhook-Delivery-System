import { defineConfig } from "vitest/config";
import { testDatabaseUrl, testRedisUrl } from "./tests/setup/env.ts";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/setup/global.ts"],
    // The suite shares one database schema; run files serially and truncate
    // between tests instead of truncating underneath a parallel worker.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
      REDIS_URL: testRedisUrl,
    },
  },
});
