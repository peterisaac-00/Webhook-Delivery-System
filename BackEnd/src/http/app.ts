import express, { type Express, type Router } from "express";
import type { Logger } from "pino";

import { createHttpLogger } from "../logging/http.js";
import { defaultLogger } from "../logging/logger.js";
import {
  errorHandler,
  fallbackErrorHandler,
  notFoundHandler,
} from "./errors.js";
import { createApiRouter, type ApiRouterOptions } from "./router.js";

/** D29: request bodies are capped at 1 MiB. */
export const MAX_REQUEST_BODY_BYTES = 1_048_576;

declare global {
  namespace Express {
    interface Request {
      /**
       * Exact request bytes captured before JSON parsing. Event ingestion needs
       * the raw `payload` member so signing and delivery can reuse the bytes the
       * producer sent (D25/D28).
       */
      rawBody?: Buffer;
    }
  }
}

export interface CreateAppOptions {
  /** Additional routes mounted before the API router, used by tests. */
  routes?: Router;
  /** Dependencies for the authenticated `/api/v1` route groups. */
  api?: ApiRouterOptions;
  /** Structured logger; tests inject a capturing destination (D19). */
  logger?: Logger;
}

/**
 * Builds the HTTP application without starting it, which keeps route tests
 * fast and lets `main.ts` own process lifecycle.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  // D19: request logging runs before body parsing so rejected/oversized
  // payloads are logged without ever logging the body itself.
  app.use(createHttpLogger(options.logger ?? defaultLogger));
  app.use(
    express.json({
      limit: MAX_REQUEST_BODY_BYTES,
      verify: (request, _response, buffer) => {
        (request as typeof request & { rawBody?: Buffer }).rawBody = buffer;
      },
    }),
  );

  if (options.routes !== undefined) {
    app.use(options.routes);
  }

  if (options.api !== undefined) {
    app.use("/api/v1", createApiRouter(options.api));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  app.use(fallbackErrorHandler);

  return app;
}
