import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { maintenanceDatabaseUrl, testDatabaseUrl, testSchema } from "./env";

const backendRoot = fileURLToPath(new URL("../../", import.meta.url));
const prismaCli = path.join(backendRoot, "node_modules", "prisma", "build", "index.js");

function runPrisma(args: string[], databaseUrl: string, input?: string): void {
  execFileSync(process.execPath, [prismaCli, ...args], {
    cwd: backendRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    input,
    stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
  });
}

/**
 * Recreates the integration-test schema from scratch and applies every
 * committed migration. This proves a clean database migrates and keeps the
 * suite independent of the development schema.
 */
export default function setup(): void {
  runPrisma(
    ["db", "execute", "--stdin"],
    maintenanceDatabaseUrl,
    `DROP SCHEMA IF EXISTS "${testSchema}" CASCADE;\n`,
  );

  runPrisma(["migrate", "deploy"], testDatabaseUrl);
}
