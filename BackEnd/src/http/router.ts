import { Router } from "express";

import {
  createBootstrapAuthMiddleware,
  createUserAuthMiddleware,
} from "./auth.js";
import { createEndpointHandler, type EndpointRoutesOptions } from "./endpoints.js";
import { createEventHandler, type EventRoutesOptions } from "./events.js";

export interface ApiRouterOptions
  extends EndpointRoutesOptions,
    EventRoutesOptions {
  bootstrapApiKey: string;
}

/**
 * Mounts authentication on the documented route groups (D6/D7):
 *   - user data routes use `Authorization: Bearer <user-key>`
 *   - `/api/v1/api-keys` uses `X-Bootstrap-Key`
 *
 * Guards live here so a route added later cannot accidentally skip
 * authentication. A request that passes authentication but has no handler yet
 * falls through to the standard 404 response.
 */
export function createApiRouter(options: ApiRouterOptions): Router {
  const router = Router();
  const requireUserAuth = createUserAuthMiddleware(options);
  const requireBootstrapAuth = createBootstrapAuthMiddleware(options);

  router.use("/events", requireUserAuth);
  router.use("/endpoints", requireUserAuth);
  router.use("/deliveries", requireUserAuth);

  router.use("/api-keys", requireBootstrapAuth);

  router.post("/endpoints", createEndpointHandler(options));
  router.post("/events", createEventHandler(options));

  return router;
}
