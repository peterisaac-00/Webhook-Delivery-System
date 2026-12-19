import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";

import { ConfigError, loadConfig } from "./config/env.js";
import { createLogger } from "./logging/logger.js";
import { startRuntime } from "./runtime.js";
import { installShutdownHandlers } from "./shutdown.js";

function loadLocalEnvironment(): void {
  try {
    loadEnvFile();
  } catch {
    // .env is optional; CI and production supply environment variables.
  }
}

export async function run(): Promise<void> {
  loadLocalEnvironment();
  const logger = createLogger();

  let config: ReturnType<typeof loadConfig>;

  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ err: error }, "Invalid environment configuration");
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  try {
    const running = await startRuntime(config, { logger });
    // Install SIGTERM/SIGINT handling before reporting readiness so an early
    // stop signal drains instead of terminating the process abruptly.
    installShutdownHandlers({ runtime: running, logger });

    if (running.server !== undefined) {
      logger.info(
        {
          port: running.server.port,
          process_role: running.role,
          component: "api",
        },
        "Webhook delivery API listening",
      );
    }

    if (running.worker !== undefined) {
      logger.info(
        {
          worker_concurrency: config.workerConcurrency,
          process_role: running.role,
          component: "worker",
        },
        "Webhook delivery worker started",
      );
    }
  } catch (error) {
    // D19: the error serializer redacts credential-shaped strings and keeps
    // internal details in structured logs rather than stdout text.
    logger.error({ err: error, component: "startup" }, "Startup failed");
    process.exitCode = 1;
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  run().catch((error: unknown) => {
    const logger = createLogger();
    logger.error({ err: error, component: "startup" }, "Startup failed");
    process.exitCode = 1;
  });
}
