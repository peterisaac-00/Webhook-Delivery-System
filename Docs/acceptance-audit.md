# M6.5 — Acceptance Audit

*Audit date:* 2026-12-20  
*Audit scope:* Every criterion in [`Docs/Details.md`](Details.md) §11 Acceptance Criteria, checked against the committed repository at the M6.5 slice  
*Decision references:* Details §11; `Docs/decisions.md` D1–D37  
*Status:* ✅ Complete — pass/fail evidence recorded

**Verdict:** **58 of 58** Details §11 criteria pass against the committed codebase and local PostgreSQL/Redis stack, with **no §11 failure**. Overall v1 delivery is **conditionally accepted**: the M6.3 public Railway deployment and smoke test are still pending manual execution, so no live public URL is claimed yet. The residual gaps, explicit v1 deferrals, and wording nuances are listed in [§4](#4-residual-gaps-deferrals-and-interpretation-notes).

## 1. Method and evidence sources

- Walked Details §11 line by line and counted all 58 criteria across its 11 categories.
- Inspected implementation in `BackEnd/src`, `BackEnd/prisma/schema.prisma`, `Infra/`, `LoadTests/`, `Postman/`, and `scripts/` against each criterion and the governing decision in `Docs/decisions.md`.
- Executed fresh local verification on 2026-12-20 (see [§5](#5-verification-commands-and-results)):
  - local Compose PostgreSQL 16.16 and Redis 7.4.12 started healthy;
  - full Vitest suite passed (**43 test files / 546 tests**);
  - signature verifier self-test passed **9/9** cases;
  - Postman collection counted statically at **6 folders / 81 requests**.
- Reviewed committed artifacts rather than re-running them in this slice:
  - k6 load-test report and scenario (`Docs/load-test-report.md`, `LoadTests/k6/ingestion.js`);
  - Postman/Newman run recorded in M4.5 (135 assertions, 0 failures);
  - deployment runbook and smoke-test script logic tests recorded in M6.3.
- Test-suite accuracy note: the suite runs against real PostgreSQL and Redis (D22) using the existing dependency-injection seams for SSRF classification and retry jitter so local receivers and deterministic retry timing work without changing production defaults. Production defaults (10-second timeout, full jitter, production classifier) are asserted separately in unit tests and source.

## 2. Verdict summary

### 2.1 Details §11 Acceptance Criteria

| Category | Criteria | Passed | Failed | Verdict |
|----------|----------|--------|--------|---------|
| Scope | 4 | 4 | 0 | ✅ Pass |
| Authentication and API Keys | 9 | 9 | 0 | ✅ Pass |
| Event Ingestion | 4 | 4 | 0 | ✅ Pass |
| Endpoint Management | 6 | 6 | 0 | ✅ Pass |
| Delivery Tracking | 5 | 5 | 0 | ✅ Pass |
| Retry and DLQ | 8 | 8 | 0 | ✅ Pass |
| Signatures and Deduplication | 4 | 4 | 0 | ✅ Pass |
| Security | 5 | 5 | 0 | ✅ Pass |
| Queue and Workers | 4 | 4 | 0 | ✅ Pass |
| Testing | 7 | 7 | 0 | ✅ Pass |
| Performance | 2 | 2 | 0 | ✅ Pass |
| **Total** | **58** | **58** | **0** | **✅ Pass** |

### 2.2 Delivery items outside §11

| Item | Status | Note |
|------|--------|------|
| M6.3 live public deployment | ⏳ Pending manual execution | Dockerfile, production Compose stack, smoke script, and Railway runbook are committed; no public URL exists until `node scripts/deploy-smoke.mjs` prints `SMOKE TEST PASSED` and the output is recorded in `Docs/todo.md` M6.3 |
| M6.3 production image / production Compose re-run | ⏳ Not run in this audit | This audit started only the local PostgreSQL/Redis Compose stack for tests; the production image build and smoke run remain M6.3 checklist steps |
| k6 load re-run | ⏳ Not re-run | Committed Run A/B measurements from 2026-12-19 reviewed; v1 defines no thresholds, so there is no pass/fail gate to re-assert |
| Postman/Newman re-run | ⏳ Not re-run | Collection structure counted statically (6 folders / 81 requests); M4.5 recorded 135 assertions, 0 failures |

## 3. Detailed criteria walkthrough

### 3.1 Scope — 4/4 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| v1 is backend-only | ✅ Pass | Repository contains `BackEnd/` application, `Infra/`, `LoadTests/`, `Postman/`, `scripts/`, and `Docs/`; `FrontEnd/` is empty and has no tracked files. `README.md` states backend-only v1. |
| No React frontend or dashboard is part of v1 | ✅ Pass | No frontend source, build, or tracked `FrontEnd` content. |
| Registration, login, and logout are not part of v1 | ✅ Pass | `BackEnd/src/http/router.ts` mounts only the 16 documented API routes (3 API-key, 6 endpoint, 3 event, 4 delivery); no registration/login/logout/session routes exist. Auth is per-request bearer/bootstrap credentials in `BackEnd/src/http/auth.ts`; `tests/http/api-contract.test.ts` sweeps all 16 routes. |
| Users and their first API key are provisioned out of band | ✅ Pass | `BackEnd/src/provisioning/provision-user.ts` and `BackEnd/src/cli/provision.ts` (`npm run provision`) create a user and first `whk_` key; no HTTP route creates users (`POST /api/v1/api-keys` requires an existing `user_id` and returns 404 otherwise). Verified by `tests/provisioning/provision-user.test.ts` and `tests/http/api-keys.test.ts`. |

### 3.2 Authentication and API Keys — 9/9 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| Ingestion through `POST /api/v1/events` requires a user API key | ✅ Pass | `router.use("/events", requireUserAuth)` in `BackEnd/src/http/router.ts`; `createUserAuthMiddleware` in `BackEnd/src/http/auth.ts` validates bearer user keys against `api_keys.key_hash`. `tests/http/events.test.ts`, `tests/http/auth.test.ts`, and `tests/http/api-contract.test.ts`. |
| User API keys authorize event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry | ✅ Pass | User auth is mounted on `/events`, `/endpoints`, and `/deliveries` before all handlers in `BackEnd/src/http/router.ts`; `tests/http/api-contract.test.ts` proves a valid user key passes authentication on every user route. |
| User API keys are not accepted as a login mechanism | ✅ Pass | No sessions, cookies, or token-issuance routes; a user key is a stateless `Authorization: Bearer` credential. `tests/http/auth.test.ts` and `tests/http/api-contract.test.ts`. |
| API key management is admin-only through a separate bootstrap key | ✅ Pass | `/api-keys` is mounted behind `createBootstrapAuthMiddleware` reading `X-Bootstrap-Key` (`BackEnd/src/http/auth.ts`, `BackEnd/src/http/router.ts`). `tests/http/api-keys.test.ts`: "requires the bootstrap key and rejects user keys with 403". |
| The bootstrap key authorizes only `/api/v1/api-keys` and cannot access user data routes | ✅ Pass | Bootstrap credential is verified only in the `/api-keys` middleware; presenting it as a bearer token on user routes returns 403 (`forbidden`) in `BackEnd/src/http/auth.ts`. `tests/http/api-contract.test.ts` sweeps every user route with the bootstrap key (403) and every admin route with the bootstrap key (allowed). |
| Missing or invalid credentials return 401, a valid credential type on an unauthorized route returns 403, and non-owned resources return 404 | ✅ Pass | `unauthorized()` (401) and `forbidden()` (403) in `BackEnd/src/http/auth.ts`; owner-scoped `findFirst` queries return `404 not_found` for foreign resources (`events.ts`, `endpoints.ts`, `deliveries.ts`). `tests/http/api-contract.test.ts` covers 401 on all user/admin routes, 403 on wrong credential type, identical 404 for foreign and unknown IDs, and 404 for cross-owner deliveries; `tests/http/auth.test.ts`, `tests/http/error-contract.test.ts`. |
| `POST /api/v1/api-keys` creates a key and must specify the target `user_id` | ✅ Pass | `parseCreateApiKeyInput` in `BackEnd/src/api-keys/create-api-key.ts` requires strict `{ user_id: uuid }`, rejects extra key metadata, and 404s on unknown user; `BackEnd/src/http/api-keys.ts` returns the plaintext once with 201. `tests/http/api-keys.test.ts`. |
| `GET /api/v1/api-keys` lists keys | ✅ Pass | `createApiKeyListHandler` in `BackEnd/src/http/api-keys.ts` returns paginated metadata only (no hash/plaintext). `tests/http/api-keys.test.ts`, `tests/security/secret-handling.test.ts`. |
| `DELETE /api/v1/api-keys/:id` deletes a key | ✅ Pass | `createApiKeyDeleteHandler` hard-deletes via `deleteMany`, returns 204, and 404 for missing/repeated IDs; deletion immediately makes the key return 401. `tests/http/api-keys.test.ts`. |

### 3.3 Event Ingestion — 4/4 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| `POST /api/v1/events` accepts an authenticated event | ✅ Pass | `createEventHandler` in `BackEnd/src/http/events.ts` behind user auth; strict `parseCreateEventInput` (`BackEnd/src/events/create-event.ts`) accepts `{ type, payload }` and rejects unknown fields; returns `202 { event_id, delivery_count }`. `tests/http/events.test.ts`, `tests/integration/full-path.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| The event is stored with a unique persistent event ID, payload, event type, and owning user | ✅ Pass | Prisma `Event` model (`BackEnd/prisma/schema.prisma`) has UUID `id`, `userId`, `type`, JSONB `payload`, and text `rawPayload`; created with `userId: request.auth.userId` and server-generated UUID. `tests/http/events.test.ts`, `tests/db/schema.test.ts`, `tests/events/raw-payload.test.ts`. |
| The event is available through `GET /api/v1/events` and `GET /api/v1/events/:id` | ✅ Pass | `createEventListHandler` and `createEventDetailHandler` in `BackEnd/src/http/events.ts` are owner-scoped and paginated. `tests/http/events.test.ts`, `tests/http/api-contract.test.ts`. |
| The event is queued for delivery | ✅ Pass | Ingestion commits one pending delivery per active, non-deleted, subscribed endpoint in the same nested create, then enqueues one BullMQ job per delivery with `jobId = delivery.id` (`BackEnd/src/http/events.ts`, `BackEnd/src/queue/delivery-queue.ts`); enqueue failure still returns 202 and the sweeper recovers. `tests/http/events.test.ts` ("enqueues one job per delivery", "still returns 202 and keeps the delivery when enqueue fails"), `tests/integration/full-path.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts` fan-out scenario. See [§4.3](#43-interpretation-notes) for per-delivery job granularity. |

### 3.4 Endpoint Management — 6/6 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| `POST`, `GET`, `GET :id`, `PATCH`, `DELETE`, and `POST :id/rotate-secret` routes under `/api/v1/endpoints` are available | ✅ Pass | All six routes are mounted behind user auth in `BackEnd/src/http/router.ts` and implemented in `BackEnd/src/http/endpoints.ts`. `tests/http/endpoints.test.ts`, `tests/http/api-contract.test.ts`. |
| Each endpoint stores a destination URL, a server-generated signing secret, `is_active` flag, and subscribed `event_types` | ✅ Pass | `Endpoint` model stores `url`, encrypted `signingSecretCiphertext` (AES-256-GCM) + `secretKeyVersion`, `isActive`, `eventTypes` (`BackEnd/prisma/schema.prisma`, `BackEnd/src/endpoints/signing-secret.ts`). `tests/endpoints/signing-secret.test.ts`, `tests/http/endpoints.test.ts`, `tests/security/secret-handling.test.ts`. |
| The secret is returned exactly once on create and exactly once after rotation, and is never returned by GET, list, or normal PATCH | ✅ Pass | `toEndpointWithSecretResponse` is used only by create and rotate handlers; `toEndpointResponse` exposes six fields without secret; `tests/http/endpoints.test.ts` and `tests/security/secret-handling.test.ts` cover create/rotate one-time return and absence from GET/list/PATCH/delivery reads. |
| Client-supplied secret fields are rejected on create and update | ✅ Pass | Strict Zod schemas in `BackEnd/src/endpoints/create-endpoint.ts` and `BackEnd/src/endpoints/update-endpoint.ts` reject unknown fields including secrets and `user_id`. `tests/http/endpoints.test.ts` ("rejects client-supplied secret fields", "rejects unknown, ownership, secret, and server-managed fields"), `tests/http/api-contract.test.ts`. |
| Endpoints belong to a user | ✅ Pass | `Endpoint.userId` relation; owner always derived from authenticated key, never request body; list/detail/update/delete/rotate are owner-scoped and return 404 for other users (`BackEnd/src/http/endpoints.ts`). `tests/http/endpoints.test.ts`, `tests/http/api-contract.test.ts`. |
| User-provided endpoint URLs pass the documented SSRF checks | ✅ Pass | URL validation and SSRF resolution on create/update/effective PATCH URL via `BackEnd/src/endpoints/validation.ts` and `BackEnd/src/security/ssrf.ts`; blocked addresses return `400 ssrf_blocked`, DNS failure `400 validation_error`; delivery-time re-validation in `BackEnd/src/worker/delivery-request.ts`. `tests/http/endpoints.test.ts`, `tests/security/ssrf.test.ts`, `tests/security/security-scenarios.test.ts`. |

### 3.5 Delivery Tracking — 5/5 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| `GET /api/v1/deliveries` and `GET /api/v1/deliveries/:id` expose delivery status | ✅ Pass | `createDeliveryListHandler` (with `status` filter and pagination) and `createDeliveryDetailHandler` in `BackEnd/src/http/deliveries.ts`; representations in `BackEnd/src/deliveries/read-delivery.ts`. `tests/http/deliveries.test.ts`, `tests/http/api-contract.test.ts`. |
| Delivery status is one of `pending`, `success`, `retrying`, or `failed` | ✅ Pass | `DELIVERY_STATUSES` in `BackEnd/src/deliveries/read-delivery.ts`; processor transitions in `BackEnd/src/worker/delivery-processor.ts` only assign these four values (`schema.prisma` defaults to `pending`). `tests/worker/delivery-processor.test.ts`, `tests/http/deliveries.test.ts`, `tests/integration/full-path.test.ts`. |
| `GET /api/v1/deliveries/:id/attempts` exposes attempt records | ✅ Pass | `createDeliveryAttemptsHandler` in `BackEnd/src/http/deliveries.ts` returns paginated `data` of attempt representations. `tests/http/deliveries.test.ts`, `tests/http/api-contract.test.ts`. |
| Each attempt records the HTTP response, status code, error message, and attempt number | ✅ Pass | `DeliveryAttempt` model has `attemptNumber`, `statusCode`, `responseBody` (capped at 4,096 bytes), `error`, `errorCode`, `classification`; result transaction writes every attempt (`BackEnd/src/worker/delivery-processor.ts`, `BackEnd/prisma/schema.prisma`). `tests/worker/delivery-processor.test.ts`, `tests/worker/failure-scenarios.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts` (503 body + error fields; 200 success). |
| Delivery and attempt reads are restricted to resources owned by the authenticated user through their event and endpoint | ✅ Pass | `deliveryOwnershipWhere(id, userId)` requires both `event.userId` and `endpoint.userId` to match the caller (`BackEnd/src/http/deliveries.ts`). `tests/http/deliveries.test.ts` ("returns 404 for a delivery owned by another user", "returns 404 when the endpoint belongs to another user"), `tests/http/api-contract.test.ts`. |

### 3.6 Retry and DLQ — 8/8 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| A failed delivery is retried up to 5 attempts | ✅ Pass | `MAX_DELIVERY_ATTEMPTS = 5` in `BackEnd/src/worker/retry-policy.ts`; claim condition `attempt_count < 5` and result state machine in `BackEnd/src/worker/delivery-processor.ts`; retryable failure with attempt `< 5` sets `retrying` and schedules the same job delayed. `tests/worker/retry-policy.test.ts`, `tests/worker/delivery-worker.test.ts` ("exhausts five attempts and marks the delivery failed"), `tests/acceptance/acceptance-scenarios.test.ts`. |
| Backoff waits are 1s, 2s, 4s, and 8s with jitter | ✅ Pass | `RETRY_BASE_DELAYS_MS = [1000, 2000, 4000, 8000]` with full jitter in `computeRetryDelayMs` (`BackEnd/src/worker/retry-policy.ts`); `tests/worker/retry-policy.test.ts` ("allows five total attempts with four retry delays", "applies full jitter across the whole base delay"), `tests/worker/failure-scenarios.test.ts` ("retries a server-down target with 1s/2s/4s/8s backoff and ends failed"). See [§4.3](#43-interpretation-notes) for full-jitter wording. |
| Each request has a 10-second timeout covering DNS, connect, TLS, upload, and response body read | ✅ Pass | `DELIVERY_REQUEST_TIMEOUT_MS = 10_000` in `BackEnd/src/worker/delivery-request.ts`; deadline starts before `resolveAndValidateTarget` DNS validation, bounds DNS via `withDeadline`, then bounds the HTTP request and body read through the remaining time and timer. `tests/worker/delivery-request.test.ts` ("uses the documented 10-second default timeout", "reports a timeout when the target does not answer", "reports DNS resolution timeout as a retryable network error"), `tests/worker/failure-scenarios.test.ts` ("retries timeouts through all five attempts and ends failed"). |
| Concurrent workers do not execute the same delivery at the same time while a claim is live, and attempt numbers are unique per delivery; a crashed worker can still cause an at-least-once duplicate after lease expiry | ✅ Pass | Atomic claim `UPDATE ... WHERE status IN ('pending','retrying') AND attempt_count < 5 AND next_attempt_at due AND claim absent/expired` sets a 30-second lease; result transaction locks the row `FOR UPDATE`, verifies `claim_token`, assigns `attempt_count + 1`, and inserts with unique `(delivery_id, attempt_number)` (`BackEnd/src/worker/delivery-processor.ts`, `BackEnd/prisma/schema.prisma`). `tests/worker/delivery-processor.test.ts` ("does not send while another worker holds a live claim", "lets only one of two concurrent processors send the request", "reclaims a delivery whose claim lease has expired", "discards the result when another worker takes the claim during the request"), `tests/worker/failure-scenarios.test.ts` ("executes a failing delivery once when duplicate jobs run concurrently"). Lease-expiry duplicate is the documented at-least-once trade-off (D15, README). |
| A delivery that exhausts retries has `failed` status | ✅ Pass | Processor sets `failed` when attempt 5 is retryable-failed or a terminal result occurs (`BackEnd/src/worker/delivery-processor.ts`). `tests/worker/delivery-worker.test.ts`, `tests/worker/failure-scenarios.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| The `failed` status is the Dead Letter Queue and no separate table is used | ✅ Pass | Prisma schema (`BackEnd/prisma/schema.prisma`) contains only `users`, `api_keys`, `endpoints`, `events`, `deliveries`, `delivery_attempts`; no DLQ table. Failed deliveries remain inspectable with full attempts via the read API (`tests/http/deliveries.test.ts`: "returns a terminal failed delivery and its five attempts for inspection"). |
| `POST /api/v1/deliveries/:id/retry` manually resends a delivery | ✅ Pass | `createDeliveryRetryHandler` in `BackEnd/src/http/deliveries.ts` accepts only `failed` deliveries (409 otherwise), creates a fresh delivery row for the same event/endpoint with a fresh five-attempt cycle, enqueues it, and returns `201 { delivery_id }`; original stays failed for audit (D12). `tests/integration/manual-retry.test.ts`, `tests/http/deliveries.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| Manual retry verifies ownership of the original delivery, event, and endpoint | ✅ Pass | The retry lookup uses `deliveryOwnershipWhere(deliveryId, request.auth.userId)`, which requires `event: { userId }` and `endpoint: { userId }` on the original delivery (`BackEnd/src/http/deliveries.ts`). `tests/http/deliveries.test.ts` ("returns 404 for a delivery owned by another user", "returns 404 when the endpoint belongs to another user" for retry), `tests/http/api-contract.test.ts`. |

### 3.7 Signatures and Deduplication — 4/4 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| Every delivery includes `X-Webhook-Event-Id`, `X-Webhook-Signature`, and `X-Webhook-Timestamp` | ✅ Pass | Header constants and `createWebhookSignatureHeaders` in `BackEnd/src/deliveries/signature.ts`; applied to every delivery request in `BackEnd/src/worker/delivery-request.ts`. `tests/deliveries/signature.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts` (captures all three headers and verifies them), `tests/integration/full-path.test.ts`. |
| The signature is HMAC-SHA256 over the raw payload and timestamp | ✅ Pass | `computeWebhookSignature` computes `HMAC-SHA256(secret, "<unix-seconds>." + rawBody)` lowercase hex over stored `raw_payload` text; tested against an independent verifier in `tests/deliveries/signature.test.ts` and `tests/deliveries/verify-signature.test.ts`. Tampered/replayed verification covered by `tests/security/security-scenarios.test.ts` and `tests/cli/verify-webhook-self-test.test.ts`. |
| The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the `whsec_` prefix | ✅ Pass | `Buffer.from(input.secret, "utf8")` in `BackEnd/src/deliveries/signature.ts`; `generateSigningSecret` returns `whsec_<base64url(32 bytes)>` (`BackEnd/src/endpoints/signing-secret.ts`). `tests/deliveries/signature.test.ts` ("uses the complete secret, including the whsec_ prefix"), `tests/endpoints/signing-secret.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts` rotation scenario proves old secret fails and rotated secret verifies. |
| The event ID is persistent so receivers can deduplicate at-least-once deliveries | ✅ Pass | The same persistent `events.id` UUID is sent as `X-Webhook-Event-Id` on every attempt and on manually retried deliveries (`BackEnd/src/worker/delivery-processor.ts`, `BackEnd/src/worker/delivery-request.ts`, D25). `tests/acceptance/acceptance-scenarios.test.ts` asserts unchanged event ID across all five automatic attempts and the manual retry delivery; README documents receiver deduplication. |

### 3.8 Security — 5/5 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| User API keys authenticate all user data routes and are restricted to the authenticated user's resources | ✅ Pass | Router mounts `requireUserAuth` on `/events`, `/endpoints`, `/deliveries` before all handlers (`BackEnd/src/http/router.ts`); every handler derives owner from `request.auth.userId` and scopes queries/updates to it. `tests/http/api-contract.test.ts` (401/403/404 sweeps across all 16 routes), `tests/http/auth.test.ts`, `tests/http/events.test.ts`, `tests/http/endpoints.test.ts`, `tests/http/deliveries.test.ts`. |
| API key management is admin-only through a separate bootstrap key, which cannot access user data routes | ✅ Pass | `createBootstrapAuthMiddleware` with `X-Bootstrap-Key` only on `/api-keys`; bootstrap key on user routes gets 403 (`BackEnd/src/http/auth.ts`). `tests/http/api-keys.test.ts`, `tests/http/api-contract.test.ts`. |
| SSRF protection blocks loopback, private, link-local, and unspecified addresses | ✅ Pass | `classifyAddress` in `BackEnd/src/security/ssrf.ts` blocks IPv4 `127/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `0.0.0.0` and IPv6 `::1`, `fc00::/7`, `fe80::/10`, `::`, including IPv4-mapped/compatible forms and zone-ID rejection; fail-closed on any blocked answer; enforced on create/update and before every delivery with pinned validated addresses (`createPinnedLookup`). `tests/security/ssrf.test.ts`, `tests/security/security-scenarios.test.ts`, `tests/http/endpoints.test.ts`, `tests/worker/delivery-request.test.ts`. |
| Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried | ✅ Pass | `classifyHttpStatus` maps 3xx (and other non-retryable 4xx) to `terminal` (`BackEnd/src/worker/classification.ts`); `sendDeliveryRequest` uses `http`/`https` request without redirect following (`BackEnd/src/worker/delivery-request.ts`); processor marks terminal results `failed` without scheduling retry. `tests/worker/classification.test.ts`, `tests/worker/delivery-request.test.ts` ("does not follow redirects"), `tests/worker/failure-scenarios.test.ts` ("fails a 3xx redirect after a single attempt and never follows it"), `tests/security/security-scenarios.test.ts` ("returns a 3xx response without following it"). |
| Signatures use the UTF-8 bytes of the complete returned signing secret, including the `whsec_` prefix | ✅ Pass | Same evidence as §3.7: `Buffer.from(input.secret, "utf8")` and `whsec_` secret generation; `tests/deliveries/signature.test.ts`, `tests/endpoints/signing-secret.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. Secrets are encrypted at rest and excluded from all read surfaces and logs (`tests/security/secret-handling.test.ts`, `tests/security/redaction.test.ts`, `tests/logging/traceability.test.ts`). |

### 3.9 Queue and Workers — 4/4 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| Events are queued in Redis-backed BullMQ | ✅ Pass | `DeliveryQueue` uses BullMQ `Queue` on `REDIS_URL` with queue name `webhook-deliveries` (`BackEnd/src/queue/delivery-queue.ts`); ingestion enqueues per delivery after the event/delivery transaction commits (`BackEnd/src/http/events.ts`). `tests/http/events.test.ts`, `tests/integration/full-path.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| Background workers take events from the queue | ✅ Pass | `startDeliveryWorker` creates a BullMQ `Worker` on `webhook-deliveries` with configured concurrency (`WORKER_CONCURRENCY`, default 5, validated 1–50) and the delivery processor (`BackEnd/src/worker/delivery-worker.ts`, `BackEnd/src/config/env.ts`). `tests/worker/delivery-worker.test.ts`, `tests/server/runtime.test.ts`, `tests/integration/full-path.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| Workers send HTTP requests to target endpoints | ✅ Pass | `createDeliveryProcessor` claims, decrypts the signing secret in the worker, calls `sendDeliveryRequest`, which resolves/validates SSRF targets, pins the connection, signs, and sends `POST` with the exact raw payload (`BackEnd/src/worker/delivery-processor.ts`, `BackEnd/src/worker/delivery-request.ts`). `tests/worker/delivery-worker.test.ts`, `tests/worker/delivery-request.test.ts`, `tests/integration/full-path.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`. |
| Every attempt is recorded | ✅ Pass | Result transaction inserts one `DeliveryAttempt` row per sent attempt, verifies claim ownership, and updates `attempt_count`/status atomically (`BackEnd/src/worker/delivery-processor.ts`); attempts visible via `GET /api/v1/deliveries/:id/attempts`. `tests/worker/delivery-processor.test.ts`, `tests/worker/failure-scenarios.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts` (5 attempts persisted as 1–5 with status codes/body, plus manual-retry attempt). |

### 3.10 Testing — 7/7 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| Unit testing covers individual functions and components | ✅ Pass | Pure/unit suites: `tests/auth/api-key.test.ts`, `tests/auth/bootstrap-key.test.ts`, `tests/cli/provision-args.test.ts`, `tests/cli/verify-webhook-args.test.ts`, `tests/cli/verify-webhook-self-test.test.ts`, `tests/config/env.test.ts`, `tests/deliveries/signature.test.ts`, `tests/deliveries/verify-signature.test.ts`, `tests/endpoints/signing-secret.test.ts`, `tests/events/create-event.test.ts`, `tests/events/raw-payload.test.ts`, `tests/security/redaction.test.ts`, `tests/security/ssrf.test.ts`, `tests/worker/retry-policy.test.ts`, `tests/worker/classification.test.ts`, `tests/logging/logger.test.ts`. |
| Integration testing covers the backend, database, and queue | ✅ Pass | Real PostgreSQL + Redis suites: `tests/integration/full-path.test.ts`, `tests/integration/manual-retry.test.ts`, `tests/acceptance/acceptance-scenarios.test.ts`, `tests/hardening/hardening-scenarios.test.ts`, `tests/server/dependency-failures.test.ts`, `tests/logging/traceability.test.ts`; all use real Compose services and Prisma migrations (D22, no DB mocks). |
| API testing covers requests, responses, validation, and authentication | ✅ Pass | `tests/http/api-contract.test.ts` (all 16 routes: 401/403 auth boundaries, ownership 404, strict validation, pagination), `tests/http/app.test.ts`, `tests/http/auth.test.ts`, `tests/http/endpoints.test.ts`, `tests/http/events.test.ts`, `tests/http/deliveries.test.ts`, `tests/http/api-keys.test.ts`, `tests/http/error-contract.test.ts`; Postman collection 81 requests also documents every route. |
| Retry testing covers automatic retries, backoff, and the 10-second timeout | ✅ Pass | `tests/worker/retry-policy.test.ts`, `tests/worker/delivery-worker.test.ts`, `tests/worker/delivery-processor.test.ts`, `tests/worker/delivery-request.test.ts`, `tests/worker/failure-scenarios.test.ts` (1s/2s/4s/8s backoff schedule with pinned jitter, five attempts, timeout through all five attempts), `tests/acceptance/acceptance-scenarios.test.ts`. |
| Failure testing covers network failures, timeouts, and unavailable target servers | ✅ Pass | `tests/worker/failure-scenarios.test.ts` (server down, timeouts, 5xx, 4xx, 3xx, concurrent duplicate jobs, oversized response body), `tests/worker/delivery-request.test.ts` (timeout, unreachable target, DNS failure/timeout, blocked target), `tests/server/dependency-failures.test.ts` (PostgreSQL/Redis outages at startup). |
| Security testing covers SSRF protection and signature verification against tampered or replayed payloads | ✅ Pass | `tests/security/ssrf.test.ts` (all blocked ranges, mixed DNS fail-closed, IP literals, zone IDs, pinning), `tests/security/security-scenarios.test.ts` (delivery-time localhost/mixed DNS blocking, TLS SNI preservation, 3xx not followed, genuine signature accepted, tampered/wrong-secret/replayed captures rejected), `tests/deliveries/signature.test.ts`, `tests/deliveries/verify-signature.test.ts`, `tests/security/secret-handling.test.ts`, `tests/security/redaction.test.ts`. Replay checks are client/verifier-side timestamp tolerance (D13). |
| Load testing covers high request volumes with k6 | ✅ Pass | `LoadTests/k6/ingestion.js` (constant-arrival-rate ingestion + queue-drain control), `LoadTests/stack.mjs` harness, `LoadTests/README.md`, and committed report `Docs/load-test-report.md` with Run A (100 events/s offered) and Run B (30 events/s offered). k6 was not re-run in this audit. |

### 3.11 Performance — 2/2 ✅

| Criterion | Verdict | Evidence |
|-----------|---------|----------|
| A k6 load test is run under high request volumes | ✅ Pass | Committed report `Docs/load-test-report.md` records the run date (2026-12-19), environment details, two runs (3,000 events at 100/s offered; 901 events at 30/s offered), and reproduction steps. See [§2.2](#22-delivery-items-outside-11) for the not-re-run note. |
| v1 defines no numeric k6 thresholds and no numeric pass/fail gate; k6 records throughput, p95/p99 latency, and error rate with environment details | ✅ Pass | `LoadTests/k6/ingestion.js` configures no thresholds ("D21: no thresholds, so k6 records metrics without a pass/fail gate"); `Docs/load-test-report.md` records ingestion/delivery throughput, p95/p99 latency, error rate, queue drain, full environment table, and explicitly states the numbers are not an SLA. |

## 4. Residual gaps, deferrals, and interpretation notes

### 4.1 Open gap

| Gap | Impact on acceptance | Closure action |
|-----|----------------------|----------------|
| M6.3 public Railway deployment and public-URL smoke test are pending manual execution | Does not fail any Details §11 criterion (all pass locally), but the M6 Phase M6.3 done-when condition and README live-link status remain open. No public URL is claimed | Follow `Docs/deployment.md`, deploy `api` and `worker` on Railway, run `node scripts/deploy-smoke.mjs --base-url https://<domain> --api-key whk_...`, record `SMOKE TEST PASSED`, then mark M6.3 ✅ in `Docs/todo.md` and `Docs/Phase.md` |

### 4.2 Explicit v1 deferrals (not §11 failures)

| Deferred item | Decision | Note |
|---------------|----------|------|
| Transactional outbox | D15 | Replaced by database source of truth + 60-second sweeper; at-least-once recovery documented |
| Rate limits | D33 | No per-key or per-IP throttling in v1 |
| Alerting and monitoring | D33 | Structured Pino logs are the only operational signal |
| Audit logging | D33 | Request/job logs provide traceability but are not an audit trail |
| Docker resource limits | D33 | Compose runs without CPU/memory caps |
| Data retention/deletion | D20 | Events, deliveries, attempts, and failed deliveries persist |
| Numeric k6 thresholds / pass/fail gate | D21 | Explicitly excluded by Details §11 Performance |
| Dual-secret rotation overlap window | D13 | `rotate-secret` replaces the old secret immediately; receiver must be updated before next delivery |
| Cursor pagination | D17 | Offset pagination only |
| Per-route roles and API key scopes | D6/D7 | Owner user keys plus bootstrap admin key only |
| React dashboard, registration, login, logout | Details §11 Scope | Explicitly out of v1 |
| `SECRET_ENCRYPTION_KEY` runtime rotation | D4/D4a | Offline documented re-encryption procedure only; no runtime route |

### 4.3 Interpretation notes

| Topic | Finding |
|-------|---------|
| "Events are queued for delivery" | Fan-out happens at ingestion (D9): one pending delivery is committed per matching endpoint and one BullMQ job represents one delivery (D15). The queue therefore carries per-delivery jobs rather than a single per-event job; the worker processes them into HTTP deliveries. |
| "Backoff waits are 1s, 2s, 4s, and 8s with jitter" | Base delays are exactly 1/2/4/8 seconds; jitter is full jitter (uniform between 0 and the base delay) per D10/D26, so an actual wait is at most the nominal value. Tests pin jitter to verify the nominal schedule and separately verify full-jitter behavior. |
| Manual retry "resends a delivery" | Per D12, manual retry creates a new delivery row for the same event and endpoint with a fresh 5-attempt cycle and leaves the original `failed` row for audit; ownership is checked through the original delivery's event and endpoint. |
| Replay protection | The server binds the Unix timestamp into the HMAC and the bundled verifier enforces the documented 300-second tolerance; the service does not keep a server-side nonce/replay cache (D13). Receiver deduplication uses the persistent `X-Webhook-Event-Id`. |
| Delivery timeout | A single 10-second deadline starts before DNS validation and bounds DNS, TCP connect, TLS, upload, and response body read; response bodies are capped at 4,096 bytes. DNS timeout is a retryable network error; SSRF block at delivery time is terminal. |
| Payload size limit | D29 caps the HTTP request body at 1 MiB (`MAX_REQUEST_BODY_BYTES` in `BackEnd/src/http/app.ts`), resolving the Details "Payload size limits" open question in implementation; event `type` is limited to 1–100 characters. |

### 4.4 Evidence limits in this audit

- The full Vitest suite was re-run fresh; k6, Newman, the production Docker image build, and Railway deployment were **not** re-run here. Their evidence is the committed report/collection/runbook and earlier milestone records.
- Load numbers come from one Windows 11 host with shared CPU/disk between the system under test, receiver, and k6 container; they are measurements, not an SLA.

## 5. Verification commands and results

| Step | Command | Result |
|------|---------|--------|
| Start dependencies | `docker compose -f Infra/docker-compose.yml up -d --wait` (from repo root) | ✅ PostgreSQL 16.16 and Redis 7.4.12 created and `healthy` |
| Run full test suite | `npm test` (from `BackEnd/`) | ✅ **43 test files passed / 546 tests passed** (0 failed, 0 skipped); duration 139.79 s |
| Verify signature verifier | `npm run verify-webhook -- --self-test` (from `BackEnd/`) | ✅ 9/9 cases behaved as expected (valid, freshness boundary, bad signature, wrong secret, stale/future timestamp, tampered body/timestamp, malformed signature) |
| Count Postman requests | Node count over `Postman/webhook-delivery-system.postman_collection.json` | ✅ 6 folders / 81 requests |
| Check k6 thresholds | Inspect `LoadTests/k6/ingestion.js` options and `Docs/load-test-report.md` | ✅ No thresholds defined; throughput, p95/p99, error rate, and environment recorded |
| Check whitespace | `git diff --check` | ✅ No whitespace errors |

## 6. Conclusion and sign-off

- Every Details §11 Acceptance Criterion (58/58) has pass evidence in the committed codebase, tests, or committed reports.
- No functional, security, retry, API, or testing failure was found.
- The remaining v1 gaps are explicit deferrals (D4a, D13, D15, D17, D20, D21, D33) and the pending M6.3 public Railway deployment/smoke verification; the latter is external to the committed code and tracked in `Docs/todo.md` M6.3.
- **M6.5 done-when** ("Pass/fail evidence is recorded") is satisfied by this document.
- **Next action to close v1:** complete the manual Railway deploy in `Docs/deployment.md`, run `node scripts/deploy-smoke.mjs --base-url https://<domain> --api-key whk_...`, and record `SMOKE TEST PASSED` in `Docs/todo.md` M6.3 before marking M6.3 ✅.
