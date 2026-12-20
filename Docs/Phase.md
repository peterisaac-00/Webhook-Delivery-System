# Webhook Delivery System — v1 Milestone Plan

This plan is organized as vertical slices, not layers. Each milestone ends with a working demo, includes its own tests, and leaves the system runnable. Settled choices live in `Docs/decisions.md`; do not re-open them during implementation.

**Rules**

- Execute milestones in order.
- A milestone is done only when every **Done when** condition is true, the demo passes, and the slice's tests are green.
- If a task needs a decision not in `Docs/decisions.md`, stop and ask.
- Do not add features outside the documented v1 scope.
- Tests are written inside each milestone, not saved for the end.

## Milestone Overview

| Milestone | Outcome | Demo | Depends on |
|-----------|---------|------|------------|
| *M0* | Decisions and tooling are settled | `decisions.md` reviewed | — |
| *M1* | Functional skeleton: event reaches a real endpoint | Event arrives at `webhook.site` | M0 |
| *M2* | Reliability: retries, failed state, sweeper, manual retry | Server offline → retries → failed → manual retry succeeds | M1 |
| *M3* | Security: signatures and SSRF protection | Verifier rejects tampered signatures and `localhost` targets | M2 |
| *M4* | Complete read and management APIs | Full Postman collection runs | M3 |
| *M5* | Operational hardening | Restart under load with safe recovery and traceable logs | M4 |
| *M6* | Validation and delivery | Live link + load-test metrics + README + demo video | M5 |

## M0 — Decisions

**Goal:** remove ambiguity before writing code.  
**Docs:** Details open questions; Architecture §1–§2

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M0.1 | Write `decisions.md` | Record identifiers, users, API keys, signing secrets, stack, auth transport, ownership, event types, delivery cardinality, retry policy, signature format, SSRF, queue reliability, deletes, pagination, errors, logging, retention, k6, and testing. | Every decision needed by M1–M6 is resolved or explicitly deferred. |
| ✅ M0.2 | Lock stack and scripts | Node.js LTS + TypeScript, Express, Prisma, PostgreSQL 16, Redis 7, BullMQ, Zod, Pino, Vitest + Supertest, k6. List `dev`, `start`, `test`, `migrate`, and `provision` scripts. | Versions and commands are recorded in `decisions.md`. |
| ✅ M0.3 | Defer non-blocking items | Keep data retention out of v1 acceptance; v1 defines no numeric k6 thresholds and no numeric pass/fail gate; k6 still records metrics. | Deferrals are explicit in `decisions.md`. |

**Demo:** walk through `decisions.md` once.  
**Exit:** owner signs off; no `CONFIRM` items remain for M1.

## M1 — Functional Skeleton

**Goal:** prove the whole path with one real delivery.  
**Docs:** Details §3–§5; Architecture §3–§5

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M1.1 | Local infrastructure | Add PostgreSQL 16 and Redis 7 to Docker Compose with named volumes, healthchecks, and an example env file. | Both services start healthy from a fresh checkout. |
| ✅ M1.2 | Schema and migration | Prisma models for users, API keys, endpoints, events, deliveries, and attempts. Include UUIDs, foreign keys, status check, JSONB payload, `event_types String[]`, encrypted signing secret fields, `secret_key_version`, soft-deleted endpoints, unique attempt numbers, delivery claim columns (`attempt_count`, `claim_token`, `claim_expires_at`, `next_attempt_at`), and core indexes. | A clean database migrates; relation and constraint tests pass. |
| ✅ M1.3 | Provisioning | CLI creates a user and first API key, prints the key once, and stores only the approved hash. Configure the bootstrap admin key from env. | A fresh database yields a usable ingestion key and admin key. |
| ✅ M1.4 | API skeleton | Express app with config validation, including `SECRET_ENCRYPTION_KEY` decoding to exactly 32 bytes, Prisma client, Zod validation, and one error handler. | App starts, connects to PostgreSQL and Redis, and rejects bad config. |
| ✅ M1.5 | Authentication | User API key authentication on user data routes. Keep the bootstrap key reserved for `/api/v1/api-keys`. | Valid key passes; missing or invalid key returns `401`. |
| ✅ M1.6 | Create endpoint | `POST /api/v1/endpoints` with URL shape validation, a server-generated signing secret, `is_active`, and `event_types`; reject client-supplied secret fields. | Endpoint is stored; the secret is returned exactly once in the create response and only its ciphertext is stored. |
| ✅ M1.7 | Ingest event | `POST /api/v1/events` authenticates, validates, stores the event, creates one `pending` delivery per matching endpoint, and enqueues one BullMQ job per delivery. | Response is `202` with the event ID and delivery count. |
| ✅ M1.8 | Worker happy path | Consume a job, load the event/endpoint/delivery, send the HTTP request with the event ID header and a 10-second timeout, record the attempt, and set `success` or `failed`. | `webhook.site` receives the event; an attempt row exists. |
| ✅ M1.9 | Slice tests and demo | Add an integration test for the full path and a short demo script. | Test suite is green; demo succeeds. |

**Demo:** create an endpoint, send an event, and show it arriving at `webhook.site`.  
**Note:** retries and signatures are intentionally absent until M2 and M3.

## M2 — Reliability

**Goal:** survive failure and make recovery visible.  
**Docs:** Details §4–§7, §11; Architecture §6

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M2.1 | Retry scheduler | Use one BullMQ job per delivery (`jobId = delivery.id`) with delayed execution: 5 total attempts, 1s/2s/4s/8s full jitter, 10-second timeout. | A failing target produces the expected attempt count and delays. |
| ✅ M2.2 | Status machine | Use the D15 atomic claim, assign `attempt_number` from the database in the result transaction, transition `pending` → `retrying` → `success`/`failed`, record every attempt with status code, response, error, number, and timestamp, and apply the result classifier. | Delivery status always matches its attempt history; concurrent workers do not execute the same delivery while a claim is live, and attempt numbers are unique. |
| ✅ M2.3 | Failed state and DLQ | Treat `failed` as terminal and as the DLQ; add no separate table. Add the minimal `GET /api/v1/deliveries/:id` and attempts view needed to inspect it. | An exhausted delivery is `failed` with 5 attempts and is readable. |
| ✅ M2.4 | Sweeper | Every 60 seconds, re-enqueue `pending`/`retrying` deliveries older than 60 seconds whose current job is missing or terminal. `waiting`, `delayed`, `active`, `prioritized`, and `waiting-children` jobs count as existing and are not duplicated. | Killing Redis or the queue after commit is recovered by the sweeper without duplicate jobs. |
| ✅ M2.5 | Manual retry | `POST /api/v1/deliveries/:id/retry` only for `failed` deliveries; verify ownership of the original delivery, event, and endpoint; create a new delivery row for the same event/endpoint and return its ID. | A failed delivery can be retried to success; the original remains for audit. |
| ✅ M2.6 | Failure tests | Simulate server down, timeout, `5xx`, non-retryable `4xx`, concurrent duplicate jobs, and an oversized response body; verify backoff, retry class, final state, single execution per delivery, and the 4,096-byte read cap. | Tests pass. |

**Demo:** take the receiver offline, show retries, reach `failed`, then manually retry and succeed.  
**Note:** full list/detail/attempts APIs are completed in M4.

## M3 — Security

**Goal:** make deliveries trustworthy and block internal targets.  
**Docs:** Details §4, §6, §8–§9; Architecture §7

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M3.1 | Signature service | Sign `HMAC-SHA256(secret, timestamp + "." + rawBody)` as lowercase hex; send event ID, timestamp, and signature headers; use the complete endpoint secret as UTF-8 bytes, including the `whsec_` prefix, decrypted only in the worker during normal runtime. Offline master-key rotation is a separate procedure (D4a). | An independent verifier accepts the request. |
| ✅ M3.2 | SSRF validator | Validate on create/update and immediately before delivery. Resolve all A/AAAA records; block loopback, private, link-local, and unspecified IPv4/IPv6. Pin the connection to a validated IP while keeping the original hostname for HTTP Host and TLS SNI. Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried. | `localhost`, `127.x`, `::1`, private ranges, link-local targets, mixed safe/blocked DNS answers, and `3xx` responses are rejected. |
| ✅ M3.3 | Secret handling audit | Confirm secrets are encrypted at rest, returned only once on create and once on rotation, never returned by GET/list/PATCH, and never logged. | Database dump and logs contain no plaintext secrets; GET, list, and PATCH responses omit them. |
| ✅ M3.4 | Verifier script | Add `scripts/verify-webhook` to check signature, timestamp freshness, and replay/tampering behavior. | Bad signature, wrong secret, stale timestamp, and tampered body are rejected. |
| ✅ M3.5 | Security tests | Cover SSRF ranges, mixed safe/blocked DNS answers, pinned-IP connections that preserve Host and TLS SNI, redirects, tampered payloads, wrong secrets, and replay windows. | Tests pass. |

**Demo:** run `npm run verify-webhook -- --self-test` (or a bad-signature capture); show it rejecting an invalid signature and an endpoint targeting `localhost`.

## M4 — Read and Management APIs

**Goal:** complete the documented API surface.  
**Docs:** Details §3–§4; Architecture §5

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M4.1 | Event reads | `GET /api/v1/events` and `GET /api/v1/events/:id` with owner scoping and pagination. | Users see only their own events. |
| ✅ M4.2 | Delivery reads | `GET /api/v1/deliveries`, `GET /api/v1/deliveries/:id`, and `GET /api/v1/deliveries/:id/attempts`, with owner scoping verified through the event and endpoint, filters, and pagination. | Status, history, and ordering are correct; cross-user reads return `404`. |
| ✅ M4.3 | Endpoint management | Add list, detail, `PATCH`, `POST :id/rotate-secret`, and soft `DELETE`; enforce ownership, re-run SSRF validation on updates, and return the secret once after rotation. | Full endpoint CRUD and secret rotation work. |
| ✅ M4.4 | API key management | `POST`, `GET`, and `DELETE /api/v1/api-keys`, bootstrap-only, with an explicit target `user_id` on create and no secrets in responses. | Admin flow works; user keys get `403`. |
| ✅ M4.5 | Postman collection | Cover every documented route, both auth modes, environment variables, and negative cases. | Collection runs end-to-end. |
| ✅ M4.6 | API tests | Sweep-test all 16 documented routes for auth boundaries (`401`/`403`), ownership (`404`), strict body/path/query validation, and D17 pagination with defaults, bounds, filter, and ordering. | Tests pass. |

**Demo:** run the complete Postman collection against a local stack.

## M5 — Hardening

**Goal:** make the system operable, not just correct.  
**Docs:** Details §8, §11; Architecture §8

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M5.1 | Structured logging | Pino JSON with request/job IDs and event/delivery/attempt IDs; redact secrets and payloads. | One delivery can be traced through API, queue, and worker. |
| ✅ M5.2 | Error contract | Apply the `{ error: { code, message, details? } }` shape and status codes; never leak stack traces in production. | Error responses match `decisions.md`. |
| ✅ M5.3 | Graceful shutdown | On `SIGTERM`, stop HTTP and the worker, close BullMQ/Redis/Prisma, and avoid losing in-flight jobs. | Restart during work loses no delivery. |
| ✅ M5.4 | Dependency failures | Define and test behavior for PostgreSQL and Redis outages; rely on fail-fast startup and the sweeper for recovery. | Failure behavior is documented and tested. |
| ✅ M5.5 | Hardening tests | Cover shutdown, error mapping, log redaction, and dependency failure. | Tests pass. |

**Demo:** restart the stack during a delivery and show safe recovery with traceable logs.

## M6 — Validation and Delivery

**Goal:** prove the system and present it well.  
**Docs:** Details §10–§11; Architecture §8–§9

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ M6.1 | Complete the test suite | Finish unit, integration, API, retry, failure, and security coverage; add one command to run it all. | Every suite is green. |
| ✅ M6.2 | k6 load test | Cover ingestion and queue drain; record throughput, p95/p99 latency, and error rate. v1 defines no numeric k6 thresholds and no numeric pass/fail gate. | Report is committed with environment details. |
| 🔶 M6.3 | Deploy | Choose Railway as the Docker-friendly host; run the same image as `api` and `worker` services with Railway PostgreSQL and Redis, apply migrations and secrets, and document the runbook. | Public URL works end-to-end (artifacts and runbook ready; awaiting manual Railway deploy and smoke verification). |
| ✅ M6.4 | README | Include architecture diagram, trade-offs (at-least-once, HMAC, backoff, sweeper vs outbox), runbook, load metrics, and demo link. | A reviewer can understand and run the project. |
| M6.5 | Demo video | Record 60 seconds: delivery, receiver offline, retries, `failed`, manual retry success. | Video is linked from the README. |
| M6.6 | Acceptance audit | Walk Details §11, confirm scope, and list residual gaps honestly. | Pass/fail evidence is recorded. |

**Demo:** live link, load-test metrics, README, and the 60-second video.

## Deferred from v1

| Item | Why deferred |
|------|--------------|
| React dashboard, registration, login, logout | Explicitly out of scope for v1. |
| Transactional outbox | The 60-second sweeper covers the enqueue/lost-job failure mode with less code. |
| Data retention/deletion jobs | Failed deliveries must remain reviewable. |
| Numeric k6 thresholds | v1 defines no numeric k6 thresholds and no numeric pass/fail gate; k6 records metrics and no SLA is defined. |
| Dual-secret rotation | v1 rotation via the dedicated route immediately replaces the previous secret; the receiver must be updated before the next delivery attempt. |
| Cursor pagination | Offset pagination is enough for v1 volume. |
| Per-route roles and API key scopes | v1 only needs owner-scoped user keys plus the bootstrap admin key. |
