import { loadEnvFile } from "node:process";

try {
  loadEnvFile();
} catch {
  // .env is optional; CI supplies the URLs directly.
}

const DEFAULT_TEST_DATABASE_URL =
  "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_test";

export const testDatabaseUrl =
  process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;

export const testRedisUrl =
  process.env["REDIS_URL"] ?? "redis://localhost:6379";

const parsedTestUrl = new URL(testDatabaseUrl);
parsedTestUrl.searchParams.set("schema", "public");

export const maintenanceDatabaseUrl = parsedTestUrl.toString();

export const testSchema = new URL(testDatabaseUrl).searchParams.get("schema") ?? "";

if (!/^[a-z_][a-z0-9_]*$/.test(testSchema) || testSchema === "public") {
  throw new Error(
    "TEST_DATABASE_URL must target a dedicated lowercase schema other than \"public\"",
  );
}
