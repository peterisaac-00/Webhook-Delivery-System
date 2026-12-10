import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";

import { ConfigError, loadConfig } from "./config/env.js";
import { startRuntime } from "./runtime.js";
import { redactSecrets } from "./security/redaction.js";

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
      console.error(redactSecrets(error.message));
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  try {
    const running = await startRuntime(config);

    if (running.server !== undefined) {
      console.log(
        `Webhook delivery API listening on port ${running.server.port} (PostgreSQL and Redis connected)`,
      );
    }

    if (running.worker !== undefined) {
      console.log(
        `Webhook delivery worker started (concurrency ${config.workerConcurrency}, PostgreSQL and Redis connected)`,
      );
    }
  } catch (error) {
    const message = redactSecrets(
      error instanceof Error ? error.message : "Unknown error",
    );
    console.error(`Startup failed: ${message}`);
    process.exitCode = 1;
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  run().catch((error: unknown) => {
    const message = redactSecrets(
      error instanceof Error ? error.message : "Unknown error",
    );
    console.error(`Startup failed: ${message}`);
    process.exitCode = 1;
  });
}
