import { Router } from "express";

import {
  createApiKeyDeleteHandler,
  createApiKeyHandler,
  createApiKeyListHandler,
  type ApiKeyRoutesOptions,
} from "./api-keys.js";
import {
  createBootstrapAuthMiddleware,
  createUserAuthMiddleware,
} from "./auth.js";
import { requireJsonContentType } from "./content-type.js";
import {
  createDeliveryAttemptsHandler,
  createDeliveryDetailHandler,
  createDeliveryListHandler,
  createDeliveryRetryHandler,
  type DeliveryRoutesOptions,
} from "./deliveries.js";
import {
  createEndpointDeleteHandler,
  createEndpointDetailHandler,
  createEndpointHandler,
  createEndpointListHandler,
  createEndpointRotateSecretHandler,
  createEndpointUpdateHandler,
  type EndpointRoutesOptions,
} from "./endpoints.js";
import {
  createEventDetailHandler,
  createEventHandler,
  createEventListHandler,
  type EventRoutesOptions,
} from "./events.js";

export interface ApiRouterOptions
  extends ApiKeyRoutesOptions,
    EndpointRoutesOptions,
    EventRoutesOptions,
    DeliveryRoutesOptions {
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

  // M4.4: API key management is bootstrap-only, hard-deletes, and returns
  // each plaintext key exactly once at creation (D3/D6/D16/D34).
  router.post(
    "/api-keys",
    requireJsonContentType,
    createApiKeyHandler(options),
  );
  router.get("/api-keys", createApiKeyListHandler(options));
  router.delete("/api-keys/:id", createApiKeyDeleteHandler(options));

  router.post(
    "/endpoints",
    requireJsonContentType,
    createEndpointHandler(options),
  );

  // M4.3: endpoint management is owner-scoped and soft-deletes on DELETE.
  router.get("/endpoints", createEndpointListHandler(options));
  router.get("/endpoints/:id", createEndpointDetailHandler(options));
  router.patch(
    "/endpoints/:id",
    requireJsonContentType,
    createEndpointUpdateHandler(options),
  );
  router.delete("/endpoints/:id", createEndpointDeleteHandler(options));
  router.post(
    "/endpoints/:id/rotate-secret",
    createEndpointRotateSecretHandler(options),
  );

  router.post("/events", requireJsonContentType, createEventHandler(options));

  // M4.1: event reads are owner-scoped through the authenticated user API key.
  router.get("/events", createEventListHandler(options));
  router.get("/events/:id", createEventDetailHandler(options));

  // M4.2: delivery reads are owner-scoped through the event and the endpoint.
  router.get("/deliveries", createDeliveryListHandler(options));
  router.get("/deliveries/:id", createDeliveryDetailHandler(options));
  router.get(
    "/deliveries/:id/attempts",
    createDeliveryAttemptsHandler(options),
  );

  // M2.5: a failed delivery is the DLQ; manual retry starts a fresh delivery
  // cycle for the same event/endpoint and leaves the original for audit (D12).
  router.post("/deliveries/:id/retry", createDeliveryRetryHandler(options));

  return router;
}
