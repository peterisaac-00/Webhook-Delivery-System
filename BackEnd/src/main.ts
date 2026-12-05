import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";

import { ConfigError, loadConfig } from "./config/env.js";
import { startServer } from "./server.js";

function loadLocalEnvironment(): void {
  try {
    loadEnvFile();
  } catch {
    // .env is optional; CI and production supply environment variables.
  }
}

export async function run(): Promise<void> {
  loadLocalEnvironment();

  let config: ReturnType<typeof loadConfig>;

  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  try {
    const running = await startServer({ config });
    console.log(
      `Webhook delivery API listening on port ${running.port} (PostgreSQL and Redis connected)`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Startup failed: ${message}`);
    process.exitCode = 1;
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  run().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Startup failed: ${message}`);
    process.exitCode = 1;
  });
}
