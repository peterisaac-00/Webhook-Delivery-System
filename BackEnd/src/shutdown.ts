import type { Logger } from "pino";

import type { ProcessRole } from "./config/env.js";
import { defaultLogger } from "./logging/logger.js";

export const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT"] as const;
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];

/** Narrow process-like signal target so tests can emit signals safely. */
export interface ShutdownSignalTarget {
  on(signal: ShutdownSignal, listener: () => void): unknown;
  off(signal: ShutdownSignal, listener: () => void): unknown;
  exitCode?: string | number | null;
}

export interface ShutdownRuntime {
  readonly role: ProcessRole;
  close(): Promise<void>;
}

export interface InstallShutdownHandlersOptions {
  runtime: ShutdownRuntime;
  logger?: Logger;
  signalTarget?: ShutdownSignalTarget;
}

export interface ShutdownController {
  /** Starts shutdown once; later calls (including other signals) reuse it. */
  shutdown(signal: ShutdownSignal): Promise<void>;
  /** Removes the installed SIGTERM/SIGINT listeners. */
  uninstall(): void;
}

/**
 * D36: every process role installs the same graceful-shutdown signal handlers.
 * The first SIGTERM/SIGINT stops accepting work and drains the runtime; a
 * second signal while draining is logged and never interrupts active work.
 */
export function installShutdownHandlers(
  options: InstallShutdownHandlersOptions,
): ShutdownController {
  const logger = options.logger ?? defaultLogger;
  const target =
    options.signalTarget ?? (process as unknown as ShutdownSignalTarget);
  const role = options.runtime.role;
  let shutdownPromise: Promise<void> | undefined;
  let installed = true;

  const shutdown = (signal: ShutdownSignal): Promise<void> => {
    if (shutdownPromise !== undefined) {
      logger.warn(
        { signal, process_role: role, component: "shutdown" },
        "Shutdown already in progress; signal ignored",
      );
      return shutdownPromise;
    }

    const startedAt = Date.now();
    logger.info(
      { signal, process_role: role, component: "shutdown" },
      "Shutdown signal received",
    );

    shutdownPromise = (async () => {
      try {
        await options.runtime.close();
      } catch (error) {
        target.exitCode = 1;
        logger.error(
          {
            err: error,
            signal,
            process_role: role,
            duration_ms: Date.now() - startedAt,
            component: "shutdown",
          },
          "Graceful shutdown failed",
        );
        throw error;
      }

      target.exitCode = 0;
      logger.info(
        {
          signal,
          process_role: role,
          duration_ms: Date.now() - startedAt,
          component: "shutdown",
        },
        "Graceful shutdown completed",
      );
    })();

    return shutdownPromise;
  };

  const onSigterm = (): void => {
    void shutdown("SIGTERM").catch(() => undefined);
  };
  const onSigint = (): void => {
    void shutdown("SIGINT").catch(() => undefined);
  };

  target.on("SIGTERM", onSigterm);
  target.on("SIGINT", onSigint);

  return {
    shutdown,
    uninstall() {
      if (!installed) {
        return;
      }
      installed = false;
      target.off("SIGTERM", onSigterm);
      target.off("SIGINT", onSigint);
    },
  };
}
