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
| *M6* | Validation and delivery | Live link + load-test metrics + README | M5 |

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
| ✅ M6.3 | Deploy | Choose Railway as the Docker-friendly host; run the same image as `api` and `worker` services with Railway PostgreSQL and Redis, apply migrations and secrets, and document the runbook. | Public URL works end-to-end: Railway API/worker active, migrations applied, user provisioned, and smoke test passed. |
| ✅ M6.4 | README | Include architecture diagram, trade-offs (at-least-once, HMAC, backoff, sweeper vs outbox), runbook, load metrics, and demo link. | A reviewer can understand and run the project. |
| ✅ M6.5 | Acceptance audit | Walk Details §11, confirm scope, and list residual gaps honestly. | Pass/fail evidence is recorded in `Docs/acceptance-audit.md`: 58/58 §11 criteria pass, with live M6.3 Railway evidence recorded. |

**Demo:** live link, load-test metrics, and README.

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

---

# Webhook Delivery System — v2 Frontend Phase Plan

This plan covers the React dashboard over the existing v1 backend API. It follows the same vertical-slice discipline as the v1 backend milestones above: phases run in order, each phase is reviewable, and a phase is done only when its **Done when** condition is true, its demo works, and its tests are green.

**Rules**

- Do not modify backend behavior or add backend routes in v2 frontend phases.
- All markdown files live inside `Docs/`.
- A phase starts only after the previous phase has passed review.
- Decisions not already recorded in `Docs/decisions.md` or `Docs/Details.md` are asked before coding.
- Tests belong to each phase, not only the final phase.

## Agreed inputs (from planning Q&A)

| Topic | Decision |
|-------|----------|
| Authentication | Paste user API key (`whk_...`); stored in `sessionStorage` for the tab session; sent as `Authorization: Bearer <key>`. |
| API access | Vite dev proxy `/api` -> `http://localhost:3000`; same-origin deployment recommended later. Backend CORS is not changed. |
| Scope | Full dashboard: connection, overview, endpoints, events, deliveries (incl. attempts + manual retry). |
| Admin API keys | Bootstrap-only routes stay outside the dashboard (no login, no `/users` listing). |
| Realtime | No SSE/WebSocket; poll lists/details while deliveries are `pending` or `retrying`. |

## Phase Overview

| Phase | Outcome | Demo | Depends on |
|-------|---------|------|------------|
| *F0* | Design and frontend decisions approved | Walk through design spec in `Docs/Details.md` | — |
| *F1* | Scaffold, design system, API client, connection shell | Connect with a provisioned `whk_` key and show the shell | F0 |
| *F2* | Overview dashboard from real API data | Dashboard shows health, recent deliveries/events, totals | F1 |
| *F3* | Endpoint management | Create, edit, rotate secret, toggle, delete an endpoint | F2 |
| *F4* | Events list, detail, and composer | Send event, inspect payload, open event detail | F3 |
| *F5* | Deliveries list, detail, attempts timeline, retry | Failing endpoint → failed attempts → manual retry succeeds | F4 |
| *F6* | Responsive/a11y polish, docs, final verification | Acceptance walkthrough and full frontend verification | F5 |

## F0 — Design definition and frontend decisions

**Goal:** settle the visual world, layout, tokens, component vocabulary, and open product/technical details before more UI code is written, in collaboration with the owner.
**Docs:** Details — Product Context (v2), Design Specification (F0)

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F0.1 | Product context | Record platform, stack, users, purpose, positioning, operating context, API constraints, principles, and accessibility for the v2 dashboard. | Product context exists in `Docs/Details.md` without inventing backend behavior. |
| ✅ F0.2 | Design specification | Define direction (Dispatch ledger; sidebar + dense tables; calm precise ops tool), tokens, layout, component vocabulary, screen specs, states, accessibility, and technical decisions. | Spec is recorded in `Docs/Details.md` and approved by the owner as written. |
| ✅ F0.3 | Open decisions and phase plan | Resolve API base URL, key storage, error parsing, polling, dialogs, secret handling, pagination, styling, and admin scope; list F0–F6 in this file. | No open decisions remain for F1; owner signs off. |

**Demo:** walk through the design spec in `Docs/Details.md` together and confirm no open questions remain for F1.
**Note:** no application code is written in F0.

---

## F1 — Scaffold, design system, API client, and connection shell

**Goal:** a runnable React + TypeScript + Vite app with the approved design tokens, shared UI primitives, typed API layer, auth-based connection screen, and authenticated layout shell.
**Docs:** Details — Design Specification (F0); Phase F1; todo.md F1
**Status:** ✅ Complete — implementation and local-stack browser demo complete (2026-12-20); owner review confirmed (2026-12-21).

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F1.1 | Vite + React + TypeScript scaffold | Pinned React 19.3.1, TypeScript 7.0.2, Vite 8.4.4, React Router 7.18.8, TanStack Query 5.108.9, lucide-react 1.94.0; Node `>=24 <25`; `/api` dev proxy via `VITE_API_PROXY_TARGET`; Vitest 5.1.2 + jsdom + Testing Library. | Project installs, builds, and runs tests; proxy target is configurable. |
| ✅ F1.2 | Design system and layout shell | Tokens and base styles from `Docs/Details.md` (`styles.css`); shared primitives (`components/ui.tsx`); ink sidebar with skip link, four nav items, connection card, disconnect, mobile top bar. | Shell matches the design spec and is keyboard reachable. |
| ✅ F1.3 | Typed API client | Cover all 13 dashboard user routes; parse the D18 envelope and `details.issues`; map network failures; handle `204`; dispatch the global `401` event. | API tests cover parsing, field issues, errors, `204`, and stored-key `401` handling. |
| ✅ F1.4 | Session, auth state, and connect flow | `sessionStorage` key with blocked-storage guards; AuthProvider validates via `GET /api/v1/endpoints?limit=1` before storing and clears cache on disconnect/401; connect screen with show/hide and friendly `401`/`403`/network errors; redirect back to requested route; placeholders and not-found route. | Connect tests pass; invalid keys are never stored; disconnect/401 returns to `/connect`. |
| ✅ F1.5 | F1 verification and demo | Run tests for API error parsing, key storage, validation helpers, format helpers, and connect flow; run typecheck, production build, and the local-stack connect demo with a provisioned `whk_` key. | 42/42 tests pass; typecheck and build pass; local-stack browser demo passes (redirect, invalid key, valid key, shell/nav, restore, disconnect, not-found, 0 console errors); F1 owner review confirmed. |

**Demo:** connect with a provisioned `whk_` key, show the shell and navigation, then disconnect and return to the connect screen.

---

## F2 — Overview dashboard

**Goal:** an operational overview built from real API data.
**Docs:** Details — Design Specification §6.2; Phase F2; todo.md F2
**Status:** ✅ Complete — implementation and local-stack browser demo complete (2026-12-20); owner review confirmed (2026-12-21).

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F2.1 | Overview data and polling | Fetch all and four status totals with five `limit=1` delivery list calls; recent deliveries (7), recent events (5), endpoint/event totals; poll while deliveries are `pending`/`retrying`. | Stats aggregation, segment computation, and polling interval tests pass; polling stops when deliveries are terminal. |
| ✅ F2.2 | Overview screen | Header actions ("Send event", "New endpoint"), recent deliveries table, recent events feed, delivery health stacked bar with linked status counts, workspace totals; loading skeletons, teaching empty states, error banners with retry. | Demo shows real data from the local stack in every panel (desktop `1440×900` and mobile `390×844`), zero console errors, zero overflow, no invented data. |
| ✅ F2.3 | Phase tests and review | Cover stat aggregation and overview loading, empty, error, and content states. | 7 files / 51 tests, typecheck, and build pass; local-stack browser demo passed (including live `pending` → `success` auto-poll settling and polling stop, plus stale-key `401` redirect); owner review confirmed. |

**Demo:** open Overview against a local stack and show delivery health, recent events/deliveries, and an in-flight delivery settling.

---

## F3 — Endpoint management

**Goal:** full endpoint CRUD and signing-secret handling through the UI.
**Docs:** Details — Design Specification §6.3; Phase F3; todo.md F3
**Status:** ✅ Complete — implementation and live-stack browser demo complete (2026-12-20); owner review confirmed (2026-12-21).

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F3.1 | Endpoint list and pagination | Paginated endpoint list with URL, event-type chips, active toggle, updated time; loading skeleton, empty state, error retry. | List renders real endpoints with 20-per-page pagination, `+N` overflow chips, and all states. |
| ✅ F3.2 | Create and edit forms | Create endpoint form (URL, event types, active) and inline edit row with client validation mirroring backend rules; surface `validation_error` issues and `ssrf_blocked`. | Tests and live demo cover validation, `ssrf_blocked`, create, and inline edit behaviors. |
| ✅ F3.3 | Secrets and lifecycle actions | One-time signing-secret dialog on create and rotate-secret with copy action and "shown once" warning; rotate and soft-delete confirmations; active/inactive toggle with pending/disabled states. | Demo creates, edits, rotates, toggles, and deletes an endpoint against the real API; secret never appears outside the dialog. |
| ✅ F3.4 | Phase tests and review | Cover endpoint form/dialog behaviors and lifecycle mutations. | 8 files / 59 tests, typecheck, build, and live-stack browser demo pass; owner review confirmed. |

**Demo:** create an endpoint, copy its signing secret, edit it, rotate the secret, toggle it inactive/active, and soft-delete it against the real API.

---

## F4 — Events list, detail, and send-event composer

**Goal:** browse events and ingest events from the dashboard.
**Docs:** Details — Design Specification §6.4; Phase F4; todo.md F4
**Status:** ✅ Complete — implementation and automated verification complete (2026-12-20); local-stack walkthrough and owner review confirmed (2026-12-21).

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F4.1 | Event list | Paginated event log with type link, short ID with copy, payload preview, received time; loading, empty, error, and pagination states. | Component tests cover list content, empty/error states, links, preview, and pagination rendering. |
| ✅ F4.2 | Event detail | Metadata panel with full event ID copy, type, received time; pretty-printed payload with copy; receiver verification callout (`X-Webhook-Event-Id`, signature, `whsec_` prefix, dedupe guidance) and link to deliveries. | Component tests cover event metadata, payload, verification guidance, and delivery link. |
| ✅ F4.3 | Send-event composer | Inline form with type field, JSON payload editor, sample helper, client validation (type bounds, valid object/array, 1 MiB limit), and inline backend issues. | Component tests cover local validation, backend field issues, successful `202`, zero-match guidance, and event/delivery links; mutations invalidate event, delivery, and overview queries. |
| ✅ F4.4 | Phase tests and review | Cover payload parsing/validation and composer result/error states. | Automated tests, typecheck, and production build pass; local-stack walkthrough and owner review confirmed (2026-12-21). |

**Demo:** ✅ complete — send an event from the composer, open its detail, and inspect the payload and delivery links against the local API.

---

## F5 — Deliveries list, detail, attempts timeline, manual retry

**Goal:** inspect delivery state and retry failed deliveries.
**Docs:** Details — Design Specification §6.5; Phase F5; todo.md F5
**Status:** ✅ F5 implementation, automated verification, and owner-confirmed local-stack walkthrough complete (2026-12-20). The live stack was exercised by the owner locally; it was not rerun in this sandbox because Docker, PostgreSQL, and Redis are unavailable here.

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F5.1 | Deliveries list | Status filter tabs (All, Pending, Retrying, Success, Failed) stored in `?status=`; paginated table with status badge, delivery/event IDs, endpoint ID, attempts `n / 5`, updated time; 3-second polling while the selected filter or a visible row is in flight. | URL filtering, pagination, and polling interval behavior are implemented and covered by automated tests. |
| ✅ F5.2 | Delivery detail and attempts timeline | Summary metadata, event panel, endpoint panel (graceful when soft-deleted), and newest-first attempts timeline with classification, HTTP status or no-response state, error text, response body, timestamps; detail and attempts poll every 2.5 seconds while in flight; 404 state for missing/foreign deliveries. | Component tests cover context, attempt fields, no-response, unavailable endpoint, and 404 states. |
| ✅ F5.3 | Manual retry | Retry button only for `failed` deliveries with loading/error handling; success callout links to the new delivery row while the original stays failed; invalidates delivery and overview queries. | Retry result and conflict/error states are covered by component tests. |
| ✅ F5.4 | Phase tests | Tests cover status filtering, pagination, polling intervals, detail/attempt rendering, deleted endpoint, missing delivery, and retry result/error states. | All automated checks pass: 11 files / 76 tests, TypeScript, production build, and whitespace check. |

**Acceptance evidence (2026-12-20):** `npm test -- --reporter=dot` — ✅ 11 files, 76 tests; `npm run build` — ✅ typecheck and production build (2296 modules; JS 362.22 kB / 109.88 kB gzip, CSS 31.08 kB / 6.78 kB gzip); `git diff --check` — ✅. Live API walkthrough — ✅ owner confirmed locally: event delivery failed after five attempts; after changing the receiver to HTTP 200, retry created a new successful delivery while the original remained failed. This was not rerun in the sandbox because Docker, PostgreSQL, and Redis are unavailable here. Owner review — ✅ confirmed.

**Phase acceptance:** implementation, automated tests, owner-confirmed end-to-end local-stack demo, and owner review are complete. The live-stack result above is an owner-reported local test, not a test run in this sandbox.

**Demo:** ✅ owner-confirmed local walkthrough — receiver failure reached five attempts; after changing the receiver to return HTTP 200, retry created a new successful delivery and preserved the original failed record.

---

## F6 — Polish, accessibility, docs, and final verification

**Goal:** production-quality finish and documentation.
**Docs:** Details — Design Specification §7–§8; Phase F6; todo.md F6
**Status:** ✅ Complete (2026-12-20); responsive/accessibility fixes, existing-doc updates, and frontend verification are complete. Browser checks used synthetic API fixtures; the previously confirmed live F5 stack test was not rerun in this Docker-less sandbox.

| # | Task | Detail | Done when |
|---|------|--------|-----------|
| ✅ F6.1 | Responsive and accessibility polish | Check desktop and mobile widths, table/scroll behavior, mobile nav; audit keyboard/focus for dialogs, toggles, forms, focus rings, and reduced-motion handling. | Chromium checks at 320, 390, 768, and 1440 px found no document overflow; tables scroll internally; dialog focus/ Escape restoration, switch keyboard activation, table keyboard scrolling, visible focus, and reduced motion verified. Placeholder contrast was corrected to the audited text token; audited text pairs are at least 4.82:1. |
| ✅ F6.2 | Documentation and evidence | Update existing docs (`Docs/Details.md`, `Docs/Architecture.md`, `Docs/Phase.md`, `Docs/todo.md`) with setup, dev proxy, API base URL, running tests/build, limitations (no login/admin/CORS), and phase evidence; do not add new markdown files. | Existing setup/architecture docs and phase evidence updated; reviewer can follow the documented frontend setup and verification commands. |
| ✅ F6.3 | Final verification and review | Run the full frontend suite, typecheck, production build, and acceptance walkthrough. | 11 test files / 76 tests pass; typecheck and production build pass; Chromium acceptance checks pass; owner-confirmed F5 live retry walkthrough recorded with its environment caveat. |

**Acceptance evidence (2026-12-20):** `npm test -- --reporter=dot` — ✅ 11 files, 76 tests; `npm run typecheck` — ✅; `npm run build` — ✅ 2296 modules (JS 362.82 kB / 109.96 kB gzip; CSS 31.14 kB / 6.79 kB gzip); Chromium responsive, keyboard, dialog, switch, table-scroll, reduced-motion, and contrast checks — ✅. At 320 px, table scrolling remained within named keyboard-focusable regions and the Connect card measured 288 px with no page overflow. Synthetic API fixtures were used for browser checks; no real key or user data was used. Docker/PostgreSQL/Redis were unavailable, so the live backend was not rerun in this sandbox; see the owner-confirmed F5 walkthrough above. `git diff --check` — ✅.

**Demo:** ✅ frontend acceptance walkthrough and checks completed; the separately owner-confirmed live backend retry walkthrough is recorded under F5.
**Optional later:** deployment notes for serving the built frontend same-origin/proxied to the API (no backend changes in this plan).

---

## Out of scope for these phases

- Registration, login, logout, sessions, `/users` listing.
- Bootstrap API-key admin screens.
- Backend changes (CORS middleware, aggregate stats routes, realtime endpoints, event/endpoint filters on delivery lists).
- Replacing or editing backend v1 milestones/docs beyond adding frontend references.
