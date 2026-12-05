import express, { type Express, type Router } from "express";

import { errorHandler, notFoundHandler } from "./errors.js";

/** D29: request bodies are capped at 1 MiB. */
export const MAX_REQUEST_BODY_BYTES = 1_048_576;

export interface CreateAppOptions {
  /** Routes mounted before the 404 and error handlers. */
  routes?: Router;
}

/**
 * Builds the HTTP application without starting it, which keeps route tests
 * fast and lets `main.ts` own process lifecycle.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: MAX_REQUEST_BODY_BYTES }));

  if (options.routes !== undefined) {
    app.use(options.routes);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
