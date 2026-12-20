# Project Todo

## Current milestone: v2 frontend F6 complete (automated checks and browser acceptance pass; F5 live-stack retry walkthrough confirmed by owner locally); F1–F4 awaiting owner review; v1 backend M6 complete (M6.1–M6.5 complete with live Railway evidence)

| Milestone | Task | Status | Completed on |
|-----------|------|--------|--------------|
| M1 | M1.1 — Local infrastructure | ✅ Done | 2026-12-05 |
| M1 | M1.2 — Schema and migration | ✅ Done | 2026-12-05 |
| M1 | M1.3 — Provisioning | ✅ Done | 2026-12-05 |
| M1 | M1.4 — API skeleton | ✅ Done | 2026-12-05 |
| M1 | M1.5 — Authentication | ✅ Done | 2026-12-05 |
| M1 | M1.6 — Create endpoint | ✅ Done | 2026-12-05 |
| M1 | M1.7 — Ingest event | ✅ Done | 2026-12-06 |
| M1 | M1.8 — Worker happy path | ✅ Done | 2026-12-06 |
| M1 | M1.9 — Slice tests and demo | ✅ Done | 2026-12-06 |
| M2 | M2.1 — Retry scheduler | ✅ Done | 2026-12-07 |
| M2 | M2.2 — Status machine | ✅ Done | 2026-12-07 |
| M2 | M2.3 — Failed state and DLQ | ✅ Done | 2026-12-07 |
| M2 | M2.4 — Sweeper | ✅ Done | 2026-12-07 |
| M2 | M2.5 — Manual retry | ✅ Done | 2026-12-08 |
| M2 | M2.6 — Failure tests | ✅ Done | 2026-12-08 |
| M3 | M3.1 — Signature service | ✅ Done | 2026-12-08 |
| M3 | M3.2 — SSRF validator | ✅ Done | 2026-12-08 |
| M3 | M3.3 — Secret handling audit | ✅ Done | 2026-12-10 |
| M3 | M3.4 — Verifier script | ✅ Done | 2026-12-10 |
| M3 | M3.5 — Security tests | ✅ Done | 2026-12-10 |
| M4 | M4.1 — Event reads | ✅ Done | 2026-12-13 |
| M4 | M4.2 — Delivery reads | ✅ Done | 2026-12-13 |
| M4 | M4.3 — Endpoint management | ✅ Done | 2026-12-13 |
| M4 | M4.4 — API key management | ✅ Done | 2026-12-18 |
| M4 | M4.5 — Postman collection | ✅ Done | 2026-12-18 |
| M4 | M4.6 — API tests | ✅ Done | 2026-12-18 |
| M5 | M5.1 — Structured logging | ✅ Done | 2026-12-18 |
| M5 | M5.2 — Error contract | ✅ Done | 2026-12-19 |
| M5 | M5.3 — Graceful shutdown | ✅ Done | 2026-12-19 |
| M5 | M5.4 — Dependency failures | ✅ Done | 2026-12-19 |
| M5 | M5.5 — Hardening tests | ✅ Done | 2026-12-19 |
| M6 | M6.1 — Complete the test suite | ✅ Done | 2026-12-19 |
| M6 | M6.2 — k6 load test | ✅ Done | 2026-12-19 |
| M6 | M6.3 — Deploy | ✅ Done | 2026-12-20 |
| M6 | M6.4 — README | ✅ Done | 2026-12-20 |
| M6 | M6.5 — Acceptance audit | ✅ Done | 2026-12-20 |
| F0 | F0 — Design definition and decisions | ✅ Done | 2026-12-20 |
| F1 | F1 — Scaffold, design system, API client, connection shell | 🔍 In review | — |
| F2 | F2 — Overview dashboard | 🔍 In review | — |
| F3 | F3 — Endpoint management | 🔍 In review | — |
| F4 | F4 — Events list, detail, and send-event composer | 🔍 In review | 2026-12-20 |
| F5 | F5 — Deliveries list, detail, attempts timeline, manual retry | ✅ Done | 2026-12-20 |
| F6 | F6 — Responsive/a11y polish, docs, final verification | ✅ Done | 2026-12-20 |

---

## M1.1 — Local infrastructure

*Goal:* Add PostgreSQL 16 and Redis 7 to Docker Compose with named volumes, healthchecks, and an example env file.

*Done when:* Both services start healthy from a fresh checkout.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Docker Compose stack | PostgreSQL 16 and Redis 7 services, pinned to the versions in `Docs/decisions.md` (D35) | `Infra/docker-compose.yml` |
| 2 | PostgreSQL service | `postgres:16.16-alpine`, binds `127.0.0.1:5432`, data in named volume `webhook_delivery_postgres_data` | `Infra/docker-compose.yml` |
| 3 | Redis service | `redis:7.4.12-alpine`, AOF persistence enabled, binds `127.0.0.1:6379`, data in named volume `webhook_delivery_redis_data` | `Infra/docker-compose.yml` |
| 4 | Healthchecks | PostgreSQL uses `pg_isready`; Redis uses `redis-cli ping`; both run every 5s with 10 retries | `Infra/docker-compose.yml` |
| 5 | Example env file | Documented Compose variables with working local defaults (`POSTGRES_*`, `POSTGRES_PORT`, `REDIS_PORT`) | `Infra/.env.example` |
| 6 | Local env ignore rule | Prevents committing a developer's `Infra/.env` | `Infra/.gitignore` |
| 7 | Infrastructure guide | Start/stop/reset commands, ports, credentials, volume names, and healthcheck details | `Infra/README.md` |

### Acceptance evidence

| Done-when criterion | Verification performed | Result |
|---------------------|------------------------|--------|
| PostgreSQL 16 starts | `docker compose up -d --wait` from a fresh state (no volumes/containers) | ✅ `postgres:16.16-alpine` reached `healthy` |
| Redis 7 starts | Same fresh-start run | ✅ `redis:7.4.12-alpine` reached `healthy` |
| Named volumes exist | `docker volume ls --filter name=webhook_delivery` | ✅ `webhook_delivery_postgres_data`, `webhook_delivery_redis_data` |
| Services actually accept connections | `pg_isready -U webhook -d webhook` and `redis-cli ping` inside the containers | ✅ `accepting connections` and `PONG` |
| Healthy from a fresh checkout | First run created network, volumes, and containers from nothing, then `--wait` exited only after both healthchecks passed | ✅ Passed |
| Restart safety | `docker compose down` followed by `up -d --wait` | ✅ Both healthy again; named volumes preserved |

### Verification commands

| Step | Command | Result |
|------|---------|--------|
| Validate Compose file | `docker compose config` (run in `Infra/`) | ✅ Valid, versions and mounts as intended |
| Start stack | `docker compose up -d --wait` | ✅ Both services `healthy` |
| Inspect status | `docker compose ps` | ✅ `Up (healthy)` for PostgreSQL and Redis |
| Check PostgreSQL | `docker compose exec -T postgres pg_isready -U webhook -d webhook` | ✅ `accepting connections` |
| Check Redis | `docker compose exec -T redis redis-cli ping` | ✅ `PONG` |
| Check named volumes | `docker volume ls --filter name=webhook_delivery` | ✅ Both volumes present |
| Restart cycle | `docker compose down && docker compose up -d --wait` | ✅ Both healthy; volumes retained |

### Notes

| Topic | Note |
|-------|------|
| Port binding | Services bind to `127.0.0.1` only, so local databases are not exposed on the LAN. |
| Defaults | The stack starts with built-in defaults, so no `.env` file is required for a fresh checkout. Copy `.env.example` to `.env` to override. |
| Redis persistence | AOF (`--appendonly yes`) is enabled so BullMQ jobs survive container restarts during development. |
| Scope | No application code, schema, or worker was added; those belong to M1.2–M1.8. |
| File layout | All new infrastructure files live under `Infra/`, per the workspace rule that created files go inside a folder. Commands are run from `Infra/`, where Compose also picks up the local `.env`. |
| Next task | M1.3 — Provisioning. |

---

## M1.2 — Schema and migration

*Goal:* Prisma models for users, API keys, endpoints, events, deliveries, and attempts, with the documented constraints and indexes.

*Done when:* A clean database migrates; relation and constraint tests pass.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Prisma project scaffold | Pinned Prisma 7.10.1, TypeScript 7.0.2, Vitest 5.1.2, ESM + NodeNext | `BackEnd/package.json`, `BackEnd/tsconfig.json` |
| 2 | Prisma configuration | Prisma 7 config using Node 24 `loadEnvFile` (no extra dotenv dependency) | `BackEnd/prisma7.config.ts` |
| 3 | Schema | Six models with UUID PKs, snake_case tables/columns, timestamps, and relations | `BackEnd/prisma/schema.prisma` |
| 4 | Initial migration | Generated SQL plus hand-written CHECK constraints | `BackEnd/prisma/migrations/20261205140842_init/migration.sql` |
| 5 | Prisma client factory | PostgreSQL driver adapter required by Prisma 7 | `BackEnd/src/db/client.ts` |
| 6 | Example env | `DATABASE_URL` and dedicated `TEST_DATABASE_URL` | `BackEnd/.env.example` |
| 7 | Test harness | Drops/recreates `webhook_test`, applies all migrations, serializes DB tests | `BackEnd/tests/setup/`, `BackEnd/vitest.config.ts` |
| 8 | Relation/constraint tests | 16 integration tests against real PostgreSQL (no mocks) | `BackEnd/tests/db/schema.test.ts` |

### Data model

| Table | Key fields | Relations / behavior |
|-------|------------|----------------------|
| `users` | `id`, unique `email`, optional `name`, timestamps | Root owner for keys, endpoints, events |
| `api_keys` | `id`, `user_id`, unique `key_hash`, `prefix`, `last_four`, `created_at` | User delete restricted |
| `endpoints` | `id`, `user_id`, `url`, `is_active`, `event_types`, `signing_secret_ciphertext`, `secret_key_version`, `deleted_at` | Soft delete; user delete restricted |
| `events` | `id`, `user_id`, `type`, JSONB `payload`, `raw_payload`, `created_at` | Delete cascades to deliveries |
| `deliveries` | `id`, `event_id`, `endpoint_id`, `status`, `attempt_count`, `claim_token`, `claim_expires_at`, `next_attempt_at`, timestamps | Event delete cascades; endpoint delete restricted |
| `delivery_attempts` | `id`, `delivery_id`, unique `attempt_number` per delivery, `status_code`, `response_body`, `error`, `error_code`, `classification` | Delivery delete cascades |

### Database constraints

| Constraint | Rule |
|------------|------|
| `deliveries_status_check` | status is `pending`, `retrying`, `success`, or `failed` |
| `deliveries_attempt_count_check` | `attempt_count` is between 0 and 5 |
| `deliveries_claim_pair_check` | claim token and expiry are both null or both set |
| `delivery_attempts_attempt_number_check` | attempt number is between 1 and 5 |
| `delivery_attempts_classification_check` | classification is `success`, `retryable`, or `terminal` |
| `endpoints_event_types_check` | at most 50 subscribed event types |
| `endpoints_secret_key_version_check` | secret key version is at least 1 |
| Unique keys | user email, API key hash, `(delivery_id, attempt_number)` |
| Foreign keys | user/endpoint references restrict deletes; event/delivery references cascade |

### Indexes

| Index | Purpose |
|-------|---------|
| `endpoints(user_id, is_active)`, `endpoints(deleted_at)` | Active endpoint lookup and soft-delete filtering |
| GIN `endpoints(event_types)` | Event-type fan-out matching |
| `events(user_id, created_at DESC)`, `events(user_id, type)` | Owner-scoped event reads |
| `deliveries(event_id)`, `deliveries(endpoint_id)` | Delivery lookups |
| `deliveries(status, updated_at)`, `deliveries(next_attempt_at)`, `deliveries(status, next_attempt_at)` | Sweeper and retry scheduling |
| `delivery_attempts(delivery_id, created_at DESC)` | Attempt history |
| `api_keys(user_id)` | Key management by owner |

### Acceptance evidence

| Criterion | Verification | Result |
|-----------|--------------|--------|
| Clean database migrates | Test global setup drops `webhook_test`, then runs `prisma migrate deploy` before every suite | ✅ Applied `20261205140842_init` from scratch |
| Relation tests pass | Ownership chain, cascade delete, restricted delete, missing FK | ✅ Passed |
| Constraint tests pass | Status, attempt count, attempt number, classification, claim pair, event-type cap, unique email/key/attempt | ✅ Passed |
| Schema matches database | `prisma migrate status` and `prisma migrate diff` | ✅ Up to date; empty diff |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 1 file, 16 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Generate client | `npm run build` or `npx prisma generate` |
| Apply migrations | `npm run migrate` |
| Create a migration | `npm run migrate:dev -- --name <name>` |
| Run tests | `npm test` |
| Check migration state | `npx prisma migrate status` |

### Notes

| Topic | Note |
|-------|------|
| Prisma 7 adapter | Prisma 7's generated client requires a driver adapter. Added `@prisma/adapter-pg@7.10.1` (same version line as `@prisma/client`); it brings `pg@8.16.3` transitively. This is a technical requirement of the pinned Prisma major, not a stack change. |
| Local toolchain | Commands ran on Node 24.16.0 / npm 11.13.0; `Docs/decisions.md` pins Node 24.23.0 / npm 11.21.3. Both are Node 24 LTS; the package declares `node >=24 <25`. |
| Test isolation | Tests use `?schema=webhook_test` in the same database. The schema is dropped and re-migrated on each run; `public` is rejected by the test env guard. |
| Attempt classification | `classification` is required and constrained because D27 requires every attempt to record its classification. |
| Scope | No API, auth, provisioning, or worker code was added; those belong to M1.3–M1.8. |
| Next task | M1.3 — Provisioning. |
| Dependency audit | `npm audit` reports 3 high advisories in Prisma CLI's transitive `effect` dependency. The suggested fix downgrades Prisma to 6.12.0, which conflicts with the D35 pin; it was left unchanged and is not a runtime dependency of the API/worker path. |

---

## M1.3 — Provisioning

*Goal:* A CLI creates a user and their first API key, prints the key once, and stores only the approved SHA-256 hash. The bootstrap admin key is configured from the environment.

*Done when:* A fresh database yields a usable ingestion key and admin key.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | API key generation | `whk_` + 32 random bytes as base64url; SHA-256 hex hash, 8-character prefix, and final four characters per D3 | `BackEnd/src/auth/api-key.ts` |
| 2 | Bootstrap admin key | Reads `BOOTSTRAP_API_KEY` from the environment, requires at least 32 characters, and compares values in constant time per D6 | `BackEnd/src/auth/bootstrap-key.ts` |
| 3 | Provisioning service | Creates the user and first key in one transaction, guards against duplicate emails, and returns the plaintext key only to the caller | `BackEnd/src/provisioning/provision-user.ts` |
| 4 | CLI argument parsing | Required `--email`, optional `--name`, `--help`, and validation against the database column limits | `BackEnd/src/cli/provision-args.ts` |
| 5 | Provision CLI | Validates the admin key before any write, prints the plaintext API key once, and supports both source and compiled entrypoints | `BackEnd/src/cli/provision.ts` |
| 6 | Example environment | Documents `BOOTSTRAP_API_KEY` and the command to generate a high-entropy value | `BackEnd/.env.example` |
| 7 | Provisioning tests | Key format/hash, bootstrap validation, argument parsing, transactional provisioning, hash lookup, and duplicate-email behavior | `BackEnd/tests/auth/`, `BackEnd/tests/cli/`, `BackEnd/tests/provisioning/` |
| 8 | Schema-aware database client | Passes the `DATABASE_URL` schema to the Prisma adapter and sets `search_path`, so generated and raw SQL target the intended schema | `BackEnd/src/db/client.ts` |

### Acceptance evidence

| Criterion | Verification | Result |
|-----------|--------------|--------|
| API key follows D3 | Generated key length and pattern checked against `whk_[A-Za-z0-9_-]{43}`; prefix is the first 8 characters after `whk_`; last four are the final 4 characters | ✅ Passed |
| Only the approved hash is stored | Recomputed SHA-256 of the printed key matched `api_keys.key_hash`; stored prefix/last four matched; no column contained the plaintext key | ✅ `plaintext_matches=0` |
| Fresh database yields an ingestion key | Migrated a new empty schema, ran `npm run provision`, then looked up the returned key by hash and found the owning user | ✅ Usable key returned |
| Bootstrap admin key is usable | `readBootstrapApiKey` accepted a 43-character env value; `verifyBootstrapApiKey` accepted the correct key and rejected a wrong key | ✅ `true` / `false` |
| Duplicate email is rejected | Second CLI run for the same email exited `1` with a clear message and created no second key | ✅ Passed |
| Compiled provisioning path works | `npm run build` then `npm run provision:prod` against the same schema | ✅ User and key created |
| No plaintext persistence | Database rows, schema, and committed files contain only hash and identification metadata; the local `.env` is gitignored | ✅ Passed |
| Test isolation | Integration tests write to `webhook_test`; `public` remained at 0 users and 0 API keys after the suite | ✅ Verified |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 5 files, 36 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Provision a user and first key | `npm run provision -- --email owner@example.com --name "Owner"` |
| Show CLI help | `npm run provision -- --help` |
| Provision from the compiled build | `npm run build && npm run provision:prod -- --email owner@example.com` |
| Generate a bootstrap key | `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` |
| Run tests | `npm test` |

### Notes

| Topic | Note |
|-------|------|
| Plaintext key | Printed to stdout exactly once and never written to the database, logs, or files. Losing it requires creating another key through the M4 admin API. |
| Bootstrap key | Env-only per D6. It is never stored in PostgreSQL. `.env.example` leaves it empty and documents generation; a development value was added to the gitignored local `.env`. |
| Minimum length | The CLI rejects bootstrap keys shorter than 32 characters as not high-entropy. A 32-byte base64url value is 43 characters. |
| Duplicate users | The CLI is create-only and refuses an existing email instead of silently minting more keys. Key rotation remains the M4 admin flow (D24). |
| Schema fix | Prisma 7's `@prisma/adapter-pg` ignores the `?schema=` query parameter by itself. `createPrismaClient` now passes the schema to the adapter and sets `search_path`, which also makes unqualified raw SQL in tests target the test schema instead of `public`. |
| Test isolation | The suite previously wrote to `public` because of the adapter behavior above. After the fix, `webhook_test` is the only schema touched by tests. |
| Scope | No HTTP routes, authentication middleware, or worker code was added; those belong to M1.4–M1.8. |
| Next task | M1.4 — API skeleton. |

---

## M1.4 — API skeleton

*Goal:* An Express app with validated configuration, a Prisma client, Zod-backed error handling, and startup checks for PostgreSQL and Redis.

*Done when:* App starts, connects to PostgreSQL and Redis, and rejects bad config.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Configuration loader | Zod-validated `DATABASE_URL`, `REDIS_URL`, `SECRET_ENCRYPTION_KEY`, and `PORT` with a clean `ConfigError` that lists every problem and never echoes secret values | `BackEnd/src/config/env.ts` |
| 2 | Secret key decoding | `SECRET_ENCRYPTION_KEY` must be standard base64 and decode to exactly 32 bytes; the loader returns the decoded `Buffer` | `BackEnd/src/config/env.ts` |
| 3 | Express app factory | Application construction without listening, `x-powered-by` disabled, JSON body parsing capped at 1 MiB, optional router mount point | `BackEnd/src/http/app.ts` |
| 4 | Error contract | One error-handling middleware plus a JSON 404 handler; maps `AppError`, `ZodError`, malformed JSON, oversized bodies, and unsupported charsets to the D18 shape | `BackEnd/src/http/errors.ts` |
| 5 | Redis client | ioredis client with `lazyConnect` so startup is explicit and testable | `BackEnd/src/redis/client.ts` |
| 6 | Startup orchestrator | Pings PostgreSQL with `SELECT 1`, connects and pings Redis, then binds the HTTP port; closes all resources if startup fails | `BackEnd/src/server.ts` |
| 7 | Single entrypoint | Loads `.env`, validates config, starts the API, prints a startup line, and exits `1` on invalid config or failed startup | `BackEnd/src/main.ts` |
| 8 | Environment example | Documents `REDIS_URL`, `PORT`, and `SECRET_ENCRYPTION_KEY` with a generation command | `BackEnd/.env.example` |
| 9 | Pinned dependencies | Express 5.3.0, Zod 4.6.7, ioredis 6.1.1, plus Supertest 7.3.2 and its types for API tests | `BackEnd/package.json`, `BackEnd/package-lock.json` |
| 10 | Tests | Config validation, secret-key decoding, error mapping, 404 shape, body limits, real PostgreSQL/Redis startup, and unreachable-Redis failure | `BackEnd/tests/config/`, `BackEnd/tests/http/`, `BackEnd/tests/server/` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Valid config is accepted | Loaded a full environment; parsed database URL, Redis URL, port, and a 32-byte key | ✅ Passed |
| `SECRET_ENCRYPTION_KEY` decodes to exactly 32 bytes | Compared the decoded `Buffer` with `Buffer.from(value, "base64")` and checked length | ✅ 32 bytes |
| Wrong secret-key lengths are rejected | Tested 31-byte and 33-byte keys | ✅ `ConfigError` |
| Non-base64 and empty secret keys are rejected | Tested malformed base64 and an empty value | ✅ `ConfigError` |
| Missing required settings are rejected | Tested missing `DATABASE_URL`, `REDIS_URL`, and `SECRET_ENCRYPTION_KEY` individually | ✅ `ConfigError` |
| Invalid URLs and ports are rejected | Tested wrong schemes, relative URLs, non-numeric ports, and port `70000`/`-1` | ✅ `ConfigError` |
| Bad config stops the process | Started the compiled app with `SECRET_ENCRYPTION_KEY=too-short` | ✅ Exit code `1`, no server started |
| App starts with real dependencies | `npm run build` then started `dist/main.js` against Compose PostgreSQL and Redis | ✅ `listening on port 3100 (PostgreSQL and Redis connected)` |
| App serves HTTP | Requested `GET /api/v1/unknown` on the running process | ✅ `404` with `not_found` JSON |
| Error handler matches D18 | Tested `AppError`, `ZodError`, malformed JSON, and a 1 MiB+ body | ✅ `409`, `400`, `400`, `413` with the documented shape |
| Startup fails when Redis is unreachable | Pointed `REDIS_URL` at `127.0.0.1:1` | ✅ Startup rejected; process did not listen |
| No stack traces in responses | Unknown errors map to `internal_error` with a generic message | ✅ Passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 8 files, 63 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start in development | `npm run dev` |
| Build and start | `npm run build && npm start` |
| Run tests | `npm test` |
| Generate a master key | `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` |
| Generate a Redis URL | `redis://localhost:6379` (matches the Compose stack) |

### Notes

| Topic | Note |
|-------|------|
| New environment names | `REDIS_URL` and `PORT` are implementation names added for startup wiring; they were not enumerated in `decisions.md`. `PORT=0` asks the OS for an ephemeral port and is used by integration tests. |
| Secret format | The master key is standard base64, not base64url (D4). A strict shape check runs before decoding because `Buffer.from(..., "base64")` silently ignores invalid characters. |
| Startup ordering | The API binds its port only after both dependency checks pass. A failed Redis connection aborts startup and closes the Prisma client. |
| Error handler | Internal error messages and stack traces are never returned. Structured logging and request IDs arrive in M5.1; a 500 currently has no log line. |
| Body parsing | The 1 MiB JSON limit is applied globally in the skeleton. The per-route `415 unsupported_media_type` behavior for ingestion is part of M1.7. |
| Process layout | `src/main.ts` is the only entrypoint. `PROCESS_ROLE` and the worker branch are wired when the worker arrives in M1.8; this milestone starts the API only. |
| Redis client | ioredis is pinned by D35. BullMQ uses the same Redis service but is only wired in M1.7. |
| Worker config | `WORKER_CONCURRENCY` (D32) is validated by the worker milestone, not the API-only skeleton. |
| Next task | M1.5 — Authentication. |

---

## M1.5 — Authentication

*Goal:* Authenticate user data routes with user API keys, reserve the bootstrap key for `/api/v1/api-keys`, and derive ownership from the credential rather than the request body.

*Done when:* A valid key passes; a missing or invalid key returns `401`.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | User auth middleware | Parses `Authorization: Bearer <user-key>`, hashes and looks up the key by `key_hash`, and attaches the derived identity | `BackEnd/src/http/auth.ts` |
| 2 | Bootstrap auth middleware | Validates `X-Bootstrap-Key` in constant time and reserves it for the admin route group | `BackEnd/src/http/auth.ts` |
| 3 | Credential boundary | Returns `403` when a valid credential type is used on the wrong route (D18): bootstrap on user data routes, user key on admin routes | `BackEnd/src/http/auth.ts` |
| 4 | Auth context | Adds `request.auth = { userId, apiKeyId }`; route handlers must use it instead of a client-supplied `user_id` (D7) | `BackEnd/src/http/auth.ts` |
| 5 | Route-group guards | Applies user auth to `/events`, `/endpoints`, and `/deliveries`, and bootstrap auth to `/api-keys` before handlers exist | `BackEnd/src/http/router.ts` |
| 6 | App wiring | Mounts the authenticated `/api/v1` router under the existing 404/error handlers | `BackEnd/src/http/app.ts`, `BackEnd/src/server.ts` |
| 7 | Startup config | Requires `BOOTSTRAP_API_KEY` (minimum 32 characters) alongside the existing validated settings | `BackEnd/src/config/env.ts` |
| 8 | Auth tests | Valid identity, valid pass-through, missing/unknown/malformed/deleted keys, wrong credential type, and bootstrap acceptance | `BackEnd/tests/http/auth.test.ts` |
| 9 | Existing test updates | Config and startup fixtures now supply `BOOTSTRAP_API_KEY`; startup asserts protected routes return `401` with no credential | `BackEnd/tests/config/env.test.ts`, `BackEnd/tests/server/start.test.ts` |

### Authentication rules

| Request | Route group | Result |
|---------|-------------|--------|
| Valid `Authorization: Bearer whk_...` | `/events`, `/endpoints`, `/deliveries` | Pass; `request.auth` contains `userId` and `apiKeyId` |
| Missing, malformed, unknown, or deleted user key | User data routes | `401 unauthorized` |
| Bootstrap key in `Authorization` | User data routes | `403 forbidden` |
| Valid `X-Bootstrap-Key` | `/api/v1/api-keys` | Pass |
| Missing or wrong bootstrap key | `/api/v1/api-keys` | `401 unauthorized` |
| Valid user key in either header | `/api/v1/api-keys` | `403 forbidden` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Valid key passes and identifies its owner | Requested a probe route through the user middleware with a provisioned key | ✅ `200` with the stored `userId` and `apiKeyId` |
| Valid key reaches user data route groups | Requested `/api/v1/events` with a provisioned key | ✅ `404` after auth (handlers arrive in M1.6/M1.7) |
| Missing key returns `401` | Requested `/api/v1/endpoints` without credentials | ✅ `401 unauthorized` |
| Invalid key returns `401` | Tested an unknown `whk_` key, non-Bearer schemes, and a tokenless Bearer header | ✅ All `401 unauthorized` |
| Deleted key stops working immediately | Deleted the key row, then reused the plaintext key | ✅ `401 unauthorized` (D24) |
| Bootstrap key is reserved for admin routes | Used the bootstrap key on `/api/v1/events` | ✅ `403 forbidden` |
| User keys never authorize admin routes | Used a valid user key in `X-Bootstrap-Key` and in `Authorization` on `/api/v1/api-keys` | ✅ Both `403 forbidden` |
| Valid bootstrap key passes | Requested `/api/v1/api-keys` with the configured key | ✅ `404` after auth (handler arrives in M4.4) |
| Missing or wrong bootstrap key returns `401` | Tested no header and a different 43-character value | ✅ `401 unauthorized` |
| Startup rejects missing/short bootstrap keys | Config tests omit the value and use `too-short` | ✅ `ConfigError` |
| No plaintext key is persisted | Auth lookup uses `SHA-256` hashes; tests provision keys through the existing service | ✅ No schema or storage change |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 9 files, 78 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start in development | `npm run dev` |
| Build and start | `npm run build && npm start` |
| Provision a user and key | `npm run provision -- --email owner@example.com` |
| Run tests | `npm test` |
| Generate a bootstrap key | `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` |

### Notes

| Topic | Note |
|-------|------|
| Fail-fast bootstrap key | `BOOTSTRAP_API_KEY` is now part of startup config, not only the provisioning CLI. The API refuses to start with a missing or short key because the admin route group cannot be authenticated safely without it. |
| Route guards before handlers | User and admin guards are mounted on the documented route groups now. Requests that pass authentication but have no handler yet fall through to the normal D18 `404`, which is expected until M1.6, M1.7, and M4.4 land. |
| Credential separation | `Authorization` and `X-Bootstrap-Key` stay distinct (D6). A valid credential presented on the wrong route gets `403`, while a missing or invalid credential of any kind gets `401`. |
| Ownership | `request.auth.userId` comes from the key's `user_id` in PostgreSQL. No auth path reads an owner from the request body (D7). |
| Key lookup | Only the SHA-256 hash is queried, using the existing unique `key_hash` index. The stored prefix and last four are identification metadata, not credentials. |
| Deleted keys | API-key rows are hard-deleted (D16/D24), so the next request using the old key immediately returns `401`. |
| Scope | No endpoint, event, delivery, or API-key handlers were added; those belong to M1.6, M1.7, M2, and M4. |
| Next task | M1.6 — Create endpoint. |

---

## M1.6 — Create endpoint

*Goal:* Create owner-scoped endpoints with a server-generated signing secret, URL shape validation, `is_active`, and subscribed `event_types`; reject client-supplied secret and ownership fields.

*Done when:* Endpoint is stored; the secret is returned exactly once in the create response and only its ciphertext is stored.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Signing-secret generation | `whsec_<base64url(32 random bytes)>` per endpoint (D4) | `BackEnd/src/endpoints/signing-secret.ts` |
| 2 | Secret encryption | AES-256-GCM with a fresh 12-byte IV and 16-byte tag, stored as base64url `iv:tag:ciphertext` (D4) | `BackEnd/src/endpoints/signing-secret.ts` |
| 3 | Create request validation | Zod body validation with URL shape rules, event-type normalization, and `.strict()` unknown-field rejection (D4/D7/D29) | `BackEnd/src/endpoints/create-endpoint.ts` |
| 4 | Create handler | `POST /api/v1/endpoints`, owner from `request.auth`, 201 response with the D34 representation plus `signing_secret` once | `BackEnd/src/http/endpoints.ts` |
| 5 | Route wiring | Mounts the create handler behind the existing user-auth guard | `BackEnd/src/http/router.ts` |
| 6 | Transport policy | Adds `ALLOW_INSECURE_HTTP` (default `false`) so https is required unless explicitly enabled for local testing (D30) | `BackEnd/src/config/env.ts`, `BackEnd/.env.example`, `BackEnd/src/server.ts` |
| 7 | Unit tests | Secret shape, uniqueness, encryption round-trip, fresh IV, wrong-key/tamper rejection, malformed ciphertext | `BackEnd/tests/endpoints/signing-secret.test.ts` |
| 8 | API tests | Creation, response shape, ciphertext-only storage, defaults, normalization, URL rules, secret/ownership rejection, auth | `BackEnd/tests/http/endpoints.test.ts` |
| 9 | Config tests | `ALLOW_INSECURE_HTTP` default, parsing, and rejection of invalid values | `BackEnd/tests/config/env.test.ts` |
| 10 | Existing test update | Authentication fixtures now supply the encryption key and transport policy | `BackEnd/tests/http/auth.test.ts` |

### Create request and response

| Item | Behavior |
|------|----------|
| Body | `{ "url": string, "is_active"?: boolean, "event_types"?: string[] }`; `url` is required, `is_active` defaults to `true`, and `event_types` defaults to `[]` |
| URL rules | Absolute http/https URL, at most 2,048 characters, no embedded credentials, no fragment; plain http only when `ALLOW_INSECURE_HTTP=true` (D29/D30) |
| `event_types` | Trimmed, de-duplicated in first-seen order, at most 50 entries, each 1-100 characters (D8/D29) |
| Rejected fields | Any unknown field, including `user_id`, `id`, `signing_secret`, `secret`, `signing_secret_ciphertext`, and `secret_key_version` (D4/D7/D29) |
| Success | `201` with `id`, `url`, `is_active`, `event_types`, `created_at`, `updated_at`, and the plaintext `signing_secret` once |
| Persistence | `signing_secret_ciphertext` only, with `secret_key_version = 1`; ownership comes from `request.auth.userId` |
| SSRF scope | DNS/address blocking is deliberately deferred to M3.2; M1.6 performs URL shape and scheme validation only |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Endpoint is stored | Created an endpoint through the authenticated route and read the row back | ✅ Stored with the authenticated owner |
| Secret is returned once | Checked the 201 response body | ✅ `signing_secret` present with the documented `whsec_` shape |
| Only ciphertext is stored | Compared the response secret with the stored column and the raw JSON row | ✅ No plaintext secret in the row; AES-256-GCM `iv:tag:ciphertext` stored |
| Stored secret is recoverable | Decrypted the stored ciphertext with the configured master key in the test | ✅ Equals the returned plaintext secret |
| Secret key version | Read the stored row | ✅ `secret_key_version = 1` |
| Ownership is credential-derived | Sent another user's `user_id` in the body | ✅ `400 validation_error`; no endpoint created |
| Client-supplied secrets are rejected | Tried `signing_secret`, `secret`, `signing_secret_ciphertext`, and `secret_key_version` | ✅ All `400 validation_error` |
| URL shape rules | Tested relative, bare-host, ftp, credentialed, fragment, empty, oversized, and plain-http URLs | ✅ All `400 validation_error`; 2,048-character boundary accepted |
| Transport policy | Sent an http URL with and without `ALLOW_INSECURE_HTTP` | ✅ Rejected by default; accepted when enabled |
| Event-type normalization | Sent untrimmed duplicates and invalid values | ✅ Trimmed and de-duplicated; empty, over-long, non-array, and 51-entry inputs rejected |
| Auth required | Created an endpoint without a key | ✅ `401 unauthorized`; no row created |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 11 files, 106 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Build | `npm run build` |
| Run tests | `npm test` |
| Create an endpoint | `POST /api/v1/endpoints` with `Authorization: Bearer <user-key>` |

### Notes

| Topic | Note |
|-------|------|
| Secret name | The create response exposes the plaintext secret as `signing_secret`; representation fields use snake_case per D34. |
| Secret visibility | The create handler is the only endpoint path that returns plaintext. GET, list, and PATCH arrive in M4.3 and must never return it (D4/D34). |
| Encryption boundary | The API encrypts on create and does not decrypt. `decryptSigningSecret` exists for the future worker and tests; it is not called by any API route. |
| Create defaults | `is_active` and `event_types` are optional because the endpoint table defines defaults; the URL remains mandatory. |
| Event-type limit | The 50-entry limit is enforced on the request array before de-duplication so the documented request bound is explicit. |
| Transport policy | `ALLOW_INSECURE_HTTP` defaults to `false`; production traffic must use https endpoints (D30). |
| SSRF deferral | No DNS resolution or address blocking was added in M1.6. The M3.2 validator will run on create/update before delivery and will reject loopback, private, link-local, and unspecified targets (D14/D31). |
| Route scope | Only `POST /api/v1/endpoints` was added. GET/list/PATCH/DELETE/rotate-secret remain in M4.3. |
| Next task | M1.7 — Ingest event. |

---

## M1.7 — Ingest event

*Goal:* Accept authenticated events, persist the event and matching pending deliveries atomically, and enqueue one BullMQ job per delivery without letting a queue outage fail ingestion.

*Done when:* Response is `202` with the event ID and delivery count.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Event request validation | Zod body validation for `type` (trimmed, 1-100 characters) and `payload` (object or array), with `.strict()` rejection of identifiers, ownership fields, timestamps, and secrets (D28/D29) | `BackEnd/src/events/create-event.ts` |
| 2 | Raw body capture | The JSON parser keeps the exact request bytes so the stored payload is not a re-serialized approximation (D25/D28) | `BackEnd/src/http/app.ts` |
| 3 | Raw payload extraction | Structural scanner returns the exact top-level `payload` member text, including whitespace, handles nested values and escapes, and follows `JSON.parse` duplicate-key semantics | `BackEnd/src/events/raw-payload.ts` |
| 4 | Ingestion handler | Media-type check, validation, owner from `request.auth`, fan-out query, transactional event/delivery commit, enqueue, and `202` response (D8/D9/D15/D28) | `BackEnd/src/http/events.ts` |
| 5 | Fan-out selection | Active, non-soft-deleted endpoints owned by the authenticated user whose `event_types` contains the event type, matched case-sensitively | `BackEnd/src/http/events.ts` |
| 6 | Delivery fan-out | One `pending` delivery per matching endpoint, created in the same transaction as the event | `BackEnd/src/http/events.ts` |
| 7 | Queue producer | BullMQ queue with `jobId = delivery.id`, one job per delivery, completed/failed jobs removed, and enqueue failures swallowed (D15) | `BackEnd/src/queue/delivery-queue.ts` |
| 8 | Route and startup wiring | Mounts `POST /api/v1/events` behind the user-auth guard and creates/readies/closes the queue with the API process | `BackEnd/src/http/router.ts`, `BackEnd/src/server.ts` |
| 9 | Unit tests | Raw-member extraction and request validation | `BackEnd/tests/events/raw-payload.test.ts`, `BackEnd/tests/events/create-event.test.ts` |
| 10 | API tests | End-to-end ingestion, fan-out, raw payload fidelity, queue jobs, validation, media types, size limit, auth, and enqueue failure | `BackEnd/tests/http/events.test.ts` |
| 11 | Existing test updates | API fixtures now supply the delivery enqueuer required by the router | `BackEnd/tests/http/auth.test.ts`, `BackEnd/tests/http/endpoints.test.ts` |

### Ingestion contract

| Item | Behavior |
|------|----------|
| Request | `POST /api/v1/events` with `Authorization: Bearer <user-key>` and `Content-Type: application/json` |
| Body | `{ "type": string, "payload": object \| array }`; `type` is trimmed, 1-100 characters, and matched case-sensitively |
| Rejected fields | Any unknown field, including `id`, `event_id`, `user_id`, `created_at`, `updated_at`, and secret fields (D28/D29) |
| Media type | Anything other than `application/json` returns `415 unsupported_media_type` (D29) |
| Body size | More than 1 MiB returns `413 payload_too_large` (D29) |
| Persistence | Event row stores JSONB `payload` plus byte-exact `raw_payload`; owner comes from `request.auth.userId` |
| Fan-out | One `pending` delivery per active, non-deleted endpoint owned by the user whose `event_types` contains the type; zero matches are allowed (D8/D9/D16) |
| Queue | One BullMQ job per delivery with `jobId = delivery.id`; job data is `{ deliveryId }` (D15) |
| Enqueue failure | The event and deliveries stay committed and the response is still `202` (D15) |
| Success | `202` with `{ "event_id": "<uuid>", "delivery_count": <integer> }` (D28) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Event is stored | Sent an event through the authenticated route and read the row back | ✅ Stored with the authenticated owner |
| Response contract | Checked status and body | ✅ `202` with UUID `event_id` and `delivery_count` |
| Raw payload fidelity | Sent payload text with non-canonical whitespace and nested values | ✅ `raw_payload` matched the exact payload slice; JSONB matched its parsed value |
| Array payload | Sent `payload` as an array | ✅ Accepted; stored as JSONB and exact raw text |
| Matching fan-out | Created active, inactive, soft-deleted, unmatched, and other-owner endpoints | ✅ Only active, non-deleted, owned endpoints containing the type received deliveries |
| Delivery state | Read each created delivery row | ✅ `pending`, `attempt_count = 0`, no claim, no `next_attempt_at` |
| Queue jobs | Read each delivery's job from Redis | ✅ One `deliver` job per delivery with `jobId = delivery.id` and `{ deliveryId }` |
| Zero matches | Sent an event no endpoint subscribed to | ✅ `202` with `delivery_count = 0`; event stored; no deliveries or jobs |
| Type normalization | Sent untrimmed and differently cased types | ✅ Trimmed; matching stayed case-sensitive |
| Request validation | Tested missing/empty/overlong `type`, missing/null/primitive payloads, and top-level arrays/null | ✅ All `400 validation_error`; no rows created |
| Client-supplied fields | Tried identifiers, ownership, timestamps, and secret fields | ✅ All `400 validation_error` |
| Media types | Sent `text/plain`, form encoding, and no content type | ✅ All `415 unsupported_media_type` |
| Malformed JSON | Sent truncated JSON | ✅ `400 validation_error` |
| Oversized body | Sent more than 1 MiB | ✅ `413 payload_too_large` |
| Auth required | Sent an event without a key | ✅ `401 unauthorized`; no event created |
| Enqueue failure | Used an enqueuer that throws | ✅ `202` with the delivery committed and no job |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 14 files, 150 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Build | `npm run build` |
| Run tests | `npm test` |
| Ingest an event | `POST /api/v1/events` with `Authorization: Bearer <user-key>` and a JSON body |

### Notes

| Topic | Note |
|-------|------|
| Raw payload | The request's exact bytes are captured by the JSON parser, then only the top-level `payload` slice is stored in `raw_payload`. Delivery re-serialization would break byte-exact signing (D25). |
| Payload extraction | The scanner trusts that the body already parsed as JSON. It still handles strings, escapes, nesting, duplicate keys, and a leading BOM so the stored slice matches what `JSON.parse` sees. |
| Media-type check | `express.json` leaves non-JSON bodies unparsed, so the handler explicitly returns `415` before validation instead of reporting a misleading `400`. |
| Atomic fan-out | Event and deliveries are created with one nested Prisma write, so enqueue only runs after both are committed (D9/D15). |
| Queue producer | `BullMQ 6.7.12` is now a runtime dependency. The queue uses its own BullMQ-managed Redis connection; the API's ioredis client remains a startup health check. |
| Queue names | Queue `webhook-deliveries`, job name `deliver`, and job data `{ deliveryId }` are implementation names chosen here; no earlier decision fixed them. |
| Enqueue errors | Failures are intentionally swallowed in the request path. The committed delivery row is the source of truth and recovery is M2's sweeper, so ingestion never fails because Redis is down (D15). |
| Worker scope | No consumer exists yet; jobs stay waiting until M1.8. Retry scheduling, claims, attempts, and the sweeper remain M2. |
| Process layout | The API creates the queue during startup and closes it during shutdown. `PROCESS_ROLE` and worker startup remain part of M1.8 (D36). |
| SSRF | Endpoint URL checks still cover shape and transport only; DNS/address blocking remains M3.2 (D14/D31). |
| Next task | M1.8 — Worker happy path. |

---

## M1.8 — Worker happy path

*Goal:* Consume a delivery job, send the event to the target endpoint with the event ID header and a 10-second timeout, record the attempt, and set `success` or `failed`.

*Done when:* `webhook.site` receives the event; an attempt row exists.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Process role configuration | `PROCESS_ROLE` (`api`, `worker`, `all`; default `all`) and `WORKER_CONCURRENCY` (integer 1-50; default 5) are validated with the rest of startup config (D32/D36) | `BackEnd/src/config/env.ts`, `BackEnd/.env.example` |
| 2 | Runtime role selection | `main.ts` starts the API, the worker, or both; `all` shares one Prisma client, and worker-only startup pings PostgreSQL before consuming | `BackEnd/src/runtime.ts`, `BackEnd/src/main.ts` |
| 3 | Delivery HTTP client | `POST` with `Content-Type: application/json`, the exact stored `raw_payload` body, `X-Webhook-Event-Id`, a 10-second timeout, no redirect following, and a 4,096-byte response cap (D25/D34) | `BackEnd/src/worker/delivery-request.ts` |
| 4 | Result classifier | `2xx` success; `408`, `425`, `429`, and `5xx` retryable; other statuses, including every `3xx`, terminal (D11/D27) | `BackEnd/src/worker/classification.ts` |
| 5 | Delivery processor | Loads the delivery, event, and endpoint; sends the request; records one attempt with the database-assigned attempt number; sets `success` or `failed` | `BackEnd/src/worker/delivery-processor.ts` |
| 6 | BullMQ consumer | Worker for `webhook-deliveries` with configured concurrency, a blocking-safe Redis connection, readiness check, error/failed listeners, and idempotent close | `BackEnd/src/worker/delivery-worker.ts` |
| 7 | HTTP client tests | Payload/header contract, redirect handling, response cap, timeout, and unreachable target | `BackEnd/tests/worker/delivery-request.test.ts` |
| 8 | Worker integration tests | Happy path, `500`, `404`, timeout, and a missing delivery | `BackEnd/tests/worker/delivery-worker.test.ts` |
| 9 | Classifier tests | Table-driven status classification | `BackEnd/tests/worker/classification.test.ts` |
| 10 | Runtime role tests | `api`, `worker`, and `all` startup, plus worker consumption | `BackEnd/tests/server/runtime.test.ts` |
| 11 | Configuration tests | Role and concurrency defaults, valid values, and rejection cases | `BackEnd/tests/config/env.test.ts` |
| 12 | Shared HTTP receiver | Loopback receiver helper that closes aborted connections | `BackEnd/tests/support/http-receiver.ts` |

### Delivery contract

| Item | Behavior |
|------|----------|
| Job | Queue `webhook-deliveries`, job name `deliver`, data `{ deliveryId }`, `jobId = delivery.id` |
| Request | `POST` to the endpoint URL with `Content-Type: application/json` |
| Body | The event's stored `raw_payload` text, byte-for-byte; never re-serialized (D25) |
| Headers | `X-Webhook-Event-Id: <event UUID>`; signature and timestamp headers are added in M3.1 |
| Timeout | 10 seconds covering DNS, connect, TLS, upload, and response body read (D25/D26) |
| Redirects | Not followed; a `3xx` is returned as a terminal result (D25) |
| Response body | Read through a 4,096-byte cap, decoded as UTF-8 with replacement, then the stream is cancelled (D34) |
| Attempt number | `attempt_count + 1`, assigned inside the result transaction; never BullMQ's counter (D15) |
| Attempt fields | `status_code`, `response_body`, `error`, `error_code`, `classification` |
| Success | A `2xx` attempt sets the delivery to `success` |
| Non-success in M1 | Any non-success attempt sets the delivery to `failed`; retry scheduling and `retrying` arrive in M2 (D15/D26) |
| Network failure | `status_code` is null, `error_code` is `timeout` or `network_error`, and classification is retryable |
| Missing/terminal delivery | The job completes without side effects and no attempt is written |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Real receiver delivery | Started `PROCESS_ROLE=all`, provisioned a user, created an endpoint targeting a fresh `webhook.site` token, and ingested one event | ✅ `webhook.site` recorded a `POST` with the event UUID in `X-Webhook-Event-Id`, `application/json`, and the event payload |
| Attempt row exists | Queried PostgreSQL for the demo event | ✅ One attempt, `attempt_number = 1`, `status_code = 200`, `classification = success`; delivery `success`, `attempt_count = 1` |
| Happy path integration | Worker test against a loopback receiver | ✅ Exact `raw_payload` and event ID received; success attempt recorded |
| Retryable failure | Receiver answered `500` | ✅ Attempt `retryable`, delivery `failed` with `attempt_count = 1` |
| Terminal failure | Receiver answered `404` | ✅ Attempt `terminal`, delivery `failed` |
| Timeout | Receiver never answered; test timeout set to 75 ms | ✅ Attempt had null status code, `error_code = timeout`, `retryable` classification |
| Redirects | Receiver answered `302` with a `Location` | ✅ Client returned the `302` instead of following it |
| Response cap | Receiver sent more than 4,096 bytes | ✅ Stored body was exactly the first 4,096 bytes |
| Unreachable target | Requested a closed loopback port | ✅ Returned `network_error` without throwing |
| Missing delivery | Enqueued a random delivery ID | ✅ Job completed and no attempt was written |
| Process roles | Started `api`, `worker`, and `all` through `startRuntime` | ✅ API-only had no worker; worker-only had no HTTP server; `all` served HTTP and consumed jobs |
| Worker concurrency | Parsed 1, 5, and 50; rejected 0, 51, -1, 2.5, and text | ✅ Startup validation matched D32 |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 18 files, 204 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Build | `npm run build` |
| Run tests | `npm test` |
| Run API and worker | `PROCESS_ROLE=all npm run dev` (PowerShell: `$env:PROCESS_ROLE='all'; npm run dev`) |
| Run API only | `PROCESS_ROLE=api npm run dev` |
| Run worker only | `PROCESS_ROLE=worker npm run dev` |

### Notes

| Topic | Note |
|-------|------|
| M1 failure semantics | This slice records one attempt. Any non-success result is `failed`; M2.1/M2.2 replace that with `retrying`, jittered delays, and `next_attempt_at`. |
| No claim yet | The D15 atomic claim, claim lease, and result-transaction lock are M2.2. For M1 the deterministic `jobId` collapses duplicate enqueues, and the result transaction skips a delivery that already reached `success` or `failed`. |
| At-least-once | A crash between the HTTP request and the result transaction can still duplicate a delivery after M2 recovery; receivers deduplicate by event ID (D15). |
| Signatures | No signature or timestamp header is sent in M1.8. M3.1 decrypts the endpoint secret and adds `X-Webhook-Timestamp` and `X-Webhook-Signature`. |
| SSRF | No DNS resolution or address pinning occurs yet; M3.2 adds the create/update and pre-delivery checks (D14). |
| Error codes | `timeout` and `network_error` are implementation-chosen `error_code` values for attempt history; no decision fixes them. |
| Body cap | The 4,096-byte read cap is implemented with the delivery client now, as required by D25/D34; M2.6 adds the oversized-body failure test. |
| Connection mode | The API producer uses `maxRetriesPerRequest: 1`; the BullMQ worker uses `maxRetriesPerRequest: null` because its blocking connection must retry indefinitely. |
| Lifecycle | `startRuntime` exposes idempotent `close()` handles used by tests. `SIGTERM` draining and dependency-shutdown behavior remain M5.3/M5.4. |
| Next task | M1.9 — Slice tests and demo. |

---

## M1.9 — Slice tests and demo

*Goal:* Prove the whole M1 path with one integration test and one short, repeatable demo.

*Done when:* Test suite is green; demo succeeds.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Full-path integration test | Starts `PROCESS_ROLE=all`, creates an endpoint and event through the real HTTP API, waits for the worker, and checks the receiver, attempt row, delivery state, event payload, and exact raw payload | `BackEnd/tests/integration/full-path.test.ts` |
| 2 | Demo script | Provisions a demo user, creates an endpoint, ingests an event, waits for the delivery attempt, and prints the result; defaults to a temporary loopback receiver and accepts `--url` for `webhook.site` | `BackEnd/src/cli/demo.ts` |
| 3 | Demo npm script | `demo: tsx src/cli/demo.ts` (recorded in D37) | `BackEnd/package.json`, `Docs/decisions.md` |
| 4 | Milestone record | Deliverables, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Demo contract

| Item | Behavior |
|------|----------|
| Default target | A temporary loopback receiver at `127.0.0.1:<ephemeral>/demo/webhook`; no network access required |
| External target | `npm run demo -- --url https://webhook.site/<token>` sends the same event to a real receiver |
| Process layout | The script starts the API and worker in one process with `PROCESS_ROLE=all`; it does not require a separately running server |
| Setup | The script provisions a fresh demo user and API key directly, then uses the documented HTTP routes for endpoint creation and ingestion |
| Event | Type `demo.created`; payload text carries deliberate whitespace to prove byte-exact delivery |
| Verification | Waits for the attempt row, prints delivery status and attempt classification, and fails the process when the target does not return `2xx` |
| Local mode | Also asserts the receiver saw `POST`, `application/json`, the event UUID header, and the exact payload text |
| Cleanup | Closes the worker, API, and local receiver even when the demo fails |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Full-path integration test | `npx vitest run tests/integration/full-path.test.ts` | ✅ 1 file, 1 test passed |
| Full-path assertions | Test checked `202` ingestion, one delivery, exact `raw_payload` and `X-Webhook-Event-Id` at the receiver, attempt `success`/`200`, delivery `success`/`attempt_count = 1`, and stored event type and payload | ✅ Passed |
| Self-contained demo | `npm run demo` (loopback receiver) | ✅ Printed `success`, HTTP `200`, attempts `1`; receiver body and header matched |
| External demo | `npm run demo -- --url https://webhook.site/<token>`, then read the token's requests | ✅ `webhook.site` recorded one `POST` with event UUID `X-Webhook-Event-Id`, `content-type: application/json`, and the exact payload text; delivery `success`, HTTP `200` |
| Unknown `--url` protocol | Script rejects anything other than absolute `http` or `https` | ✅ Covered by input validation |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 19 files, 205 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Build | `npm run build` |
| Run tests | `npm test` |
| Run the demo with a local receiver | `npm run demo` |
| Run the demo against webhook.site | `npm run demo -- --url https://webhook.site/<token>` |
| Show demo help | `npm run demo -- --help` |

### Notes

| Topic | Note |
|-------|------|
| Scope | This slice adds verification and a demo only; it does not change the M1 delivery behavior. Retries, signatures, and SSRF checks remain M2–M3. |
| Demo data | The demo leaves its user, endpoint, event, delivery, and attempt in the development database so the result can be inspected. Use `--email` with a new address when repeating it. |
| Local target | The demo enables `ALLOW_INSECURE_HTTP` only for an `http` target, so the loopback receiver works without weakening the default endpoint policy for `https` targets. |
| Docker dependency | PostgreSQL and Redis from `Infra/docker-compose.yml` must be running; the demo uses the same `BackEnd/.env` configuration as the application. |
| npm script | D37 was extended with `demo`; the five required scripts are unchanged. |
| Next task | M2.1 — Retry scheduler. |

---

## M2.1 — Retry scheduler

*Goal:* Retry transient delivery failures without adding a second BullMQ job, using delayed execution with the documented five-attempt budget and full-jitter backoff.

*Done when:* A failing target produces the expected attempt count and delays.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Retry policy module | `MAX_DELIVERY_ATTEMPTS = 5`, base delays `1s/2s/4s/8s`, and full jitter with an injectable random source (D10/D26) | `BackEnd/src/worker/retry-policy.ts` |
| 2 | Retry scheduling in the processor | A retryable failure before attempt 5 commits `retrying` and `next_attempt_at`, then moves the same BullMQ job to delayed and throws `DelayedError`; success and terminal results commit `success`/`failed` and clear `next_attempt_at` (D10/D11/D15/D26) | `BackEnd/src/worker/delivery-processor.ts` |
| 3 | Worker option plumbing | `retryRandom` is accepted by the worker so tests can pin the jitter schedule | `BackEnd/src/worker/delivery-worker.ts` |
| 4 | Retry policy unit tests | Budget, delay slots, full-jitter bounds, and out-of-range attempts | `BackEnd/tests/worker/retry-policy.test.ts` |
| 5 | Processor tests | Retry scheduling and status transitions; M2.2 later replaced the stubbed persistence with real-database claim tests | `BackEnd/tests/worker/delivery-processor.test.ts` |
| 6 | Worker retry tests | First retry keeps the same delayed job; five retryable failures exhaust to `failed`; terminal errors never retry; a timeout is retryable | `BackEnd/tests/worker/delivery-worker.test.ts` |
| 7 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Retry contract

| Item | Behavior |
|------|----------|
| Job identity | One BullMQ job per delivery, `jobId = delivery.id`, job name `deliver`, data `{ deliveryId }` (D15) |
| Retry budget | Five total attempts per delivery: the initial request plus four retries (D10/D26) |
| Delay slots | Wait after a failed attempt: attempt 1 → up to 1s, attempt 2 → up to 2s, attempt 3 → up to 4s, attempt 4 → up to 8s (D26) |
| Full jitter | Each delay is uniform between 0 and its base delay; `Math.random` in production is replaceable in tests (D26) |
| Retryable results | `408`, `425`, `429`, `5xx`, network errors, and timeouts (D11) |
| Terminal results | Any other status, including every `3xx`, records `failed` immediately with no retry (D11) |
| Success | A `2xx` records `success`, `attempt_count` increments, and `next_attempt_at` is cleared |
| Retrying | A retryable failure before attempt 5 records `retrying`, increments `attempt_count`, and sets `next_attempt_at` from the jittered delay |
| Exhaustion | A retryable failure on attempt 5 records `failed` and stops; there is no sixth attempt (D26) |
| Reschedule mechanism | The processor calls `job.moveToDelayed(nextAttemptAt, token)` on the current job and throws `DelayedError`; no second job is added (D15) |
| Attempt number | Assigned in the result transaction as `attempt_count + 1`; BullMQ's `attemptsMade` is never used (D15/D26) |
| Timeout | Each HTTP request keeps the 10-second delivery deadline (D10/D25) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Retry delay and scheduling policy | Ran the retry-policy, delivery-processor, and classifier tests with a database-free Vitest config during this slice (the processor tests moved to the real database in M2.2) | ✅ 3 files, 34 tests passed |
| First retry keeps one delayed job | Worker test with an always-`500` receiver and pinned jitter; checked attempt 1, `retrying`, future `next_attempt_at`, and the same `jobId` in a delayed state | ✅ Passed |
| Five attempts then failed | Worker test with an always-`503` receiver and zero jitter; expected attempt numbers 1–5, all retryable, then `failed`/`attempt_count = 5`/null `next_attempt_at` | ✅ Passed |
| Terminal errors do not retry | Worker test with a `404` receiver; expected one attempt and `failed` | ✅ Passed |
| Timeout remains retryable | Worker test with a 75 ms override; expected `error_code = timeout` and `retrying` | ✅ Passed |
| Existing success path | Full-path integration test checked the delivered payload, attempt, and `success` state | ✅ Passed |
| Full suite | `npm test` with `REDIS_URL=redis://localhost:6379/1` to avoid the running dev worker | ✅ 21 files, 212 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Run tests beside a dev worker | `$env:REDIS_URL='redis://localhost:6379/1'; npm test` |

### Notes

| Topic | Note |
|-------|------|
| Scope split | This slice schedules retries and records `retrying`/`next_attempt_at`. The D15 atomic claim, claim lease, and claim-token result lock remain M2.2. |
| Same-job retries | `moveToDelayed` plus `DelayedError` keeps `jobId = delivery.id` stable for every attempt, as D15 requires; a retry never enqueues a second job. |
| Commit before delay | The transaction commits the attempt, status, and `next_attempt_at` before the job is moved. If the process crashes between the two, the M2.4 sweeper can recover from the committed row. |
| Concurrent jobs | Duplicate jobs are still collapsed by the deterministic `jobId`; the atomic claim that protects overlapping leases is M2.2. |
| Timer ownership | BullMQ owns the delay; the database remains the audit source of truth (D10/D26). |
| Delay testability | `retryRandom` exists only for deterministic tests. Production always uses `Math.random`; zero jitter makes the exhaustion test fast without changing the delay slots under test. |
| Redis isolation | A running `npm run dev` worker consumes from the same `webhook-deliveries` queue and steals test jobs, so the suite must run without one or against a separate Redis database (`REDIS_URL=redis://localhost:6379/1`). |
| Next task | M2.2 — Status machine. |

---

## M2.2 — Status machine

*Goal:* Make delivery execution safe under duplicate and concurrent jobs by claiming each delivery atomically, assigning attempt numbers from the database, and committing the attempt with its next status under a row lock.

*Done when:* Delivery status always matches its attempt history; concurrent workers do not execute the same delivery while a claim is live, and attempt numbers are unique.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Atomic claim | One `UPDATE ... RETURNING` claims a delivery only when it is `pending`/`retrying`, has attempts left, its backoff is due, and any previous claim is absent or expired; the claim sets a fresh token, a 30-second lease, and `updated_at` without changing status (D15) | `BackEnd/src/worker/delivery-processor.ts` |
| 2 | Status machine | `success` for `2xx`; `retrying` plus jittered `next_attempt_at` for a retryable failure before attempt 5; `failed` for a terminal result or a failed attempt 5 (D11/D15/D26) | `BackEnd/src/worker/delivery-processor.ts` |
| 3 | Result transaction | Locks the delivery row with `SELECT ... FOR UPDATE`, verifies the claim token, assigns `attempt_count + 1`, inserts the attempt, and commits status, count, `next_attempt_at`, and claim clearing together (D15) | `BackEnd/src/worker/delivery-processor.ts` |
| 4 | Failed-claim handling | A live claim, terminal status, or exhausted attempts completes the job with no side effects; a future `next_attempt_at` moves the same job to delayed until that time (D15) | `BackEnd/src/worker/delivery-processor.ts` |
| 5 | Processor tests | Real-database tests for claim success, live-claim suppression, backoff deferral, concurrent processors, expired-lease reclaim, claim takeover during a request, and retry scheduling | `BackEnd/tests/worker/delivery-processor.test.ts` |
| 6 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Status-machine contract

| Item | Behavior |
|------|----------|
| Claim predicate | `status IN ('pending','retrying')` AND `attempt_count < 5` AND (`next_attempt_at IS NULL` OR due) AND (`claim_token IS NULL` OR lease expired) (D15) |
| Claim write | Sets a fresh `claim_token`, `claim_expires_at = now() + 30 seconds`, and `updated_at = now()` in one atomic UPDATE |
| Claim status | Claiming never changes the delivery status (D15) |
| Claim lease | Fixed at 30 seconds and never renewed; the 10-second HTTP timeout plus local work fits inside it (D15) |
| Failed claim | Writes no attempt and changes no status; the worker completes unless the only blocker is a future `next_attempt_at` (D15) |
| Backoff deferral | When the backoff is not due, the same job moves to delayed until `next_attempt_at` (D15) |
| Attempt number | Assigned only in the result transaction after the request, as `attempt_count + 1`, and protected by the unique `(delivery_id, attempt_number)` constraint (D15) |
| Result lock | The result transaction locks the delivery row and verifies the claim token before inserting the attempt (D15) |
| Token mismatch | The result is discarded without writing an attempt or changing the delivery, because another worker now owns it (D15) |
| Commit contents | Attempt row plus status, `attempt_count`, `updated_at`, optional `next_attempt_at`, and cleared `claim_token`/`claim_expires_at` (D15) |
| Success | A `2xx` records `success` and clears `next_attempt_at` |
| Retrying | A retryable failure before attempt 5 records `retrying` and the jittered `next_attempt_at` |
| Failed | A terminal result or a retryable failure on attempt 5 records `failed` |
| Concurrency | Concurrent workers cannot send the same delivery while a claim is live; the loser completes with no side effects |
| Lease expiry | A crashed worker's lease expires and the recovered job may claim again; delivery remains at-least-once (D15) |
| Terminal states | `success` and `failed` are never claimable (D15) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Claim and successful attempt | Processor test claimed a pending delivery, received `200`, recorded attempt 1, set `success`, and cleared claim fields | ✅ Passed |
| Live claim blocks execution | Processor test with another worker's unexpired claim sent no request, wrote no attempt, and left the delivery unchanged | ✅ Passed |
| Backoff deferral | Processor test with a future `next_attempt_at` sent nothing and moved the job to delayed at that timestamp | ✅ Passed |
| Concurrent processors | Two processors raced for one delivery against a slow receiver; exactly one request and one attempt were recorded | ✅ Passed |
| Expired lease reclaim | Processor test with an expired claim sent the request and recorded the attempt | ✅ Passed |
| Claim takeover | The receiver replaced the claim token mid-request; the result transaction discarded the result with no attempt written | ✅ Passed |
| Retry scheduling preserved | A `500` recorded attempt 1 as `retrying` and moved the same job to delayed with the committed `next_attempt_at` | ✅ Passed |
| Attempt numbers | Retry tests produced contiguous, unique attempt numbers 1–5 | ✅ Passed |
| Full suite | `npm test` with `REDIS_URL=redis://localhost:6379/1` to avoid the running dev worker | ✅ 21 files, 216 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Run tests beside a dev worker | `$env:REDIS_URL='redis://localhost:6379/1'; npm test` |

### Notes

| Topic | Note |
|-------|------|
| Claim implementation | The claim is a single raw PostgreSQL `UPDATE ... RETURNING`, so eligibility, the token, and the lease are decided atomically without a read-then-write race. |
| Result lock | The result transaction starts with `SELECT ... FOR UPDATE`; Prisma then inserts the attempt and updates the delivery in the same transaction. |
| Database clock | Claim and deferral decisions compare `next_attempt_at` and `claim_expires_at` with `now()` in SQL; the jittered delay itself is computed in Node. |
| Claim clearing | The result commit sets both claim fields to null, satisfying the paired-claim check constraint. |
| Crash window | A crash after the HTTP request but before the result commit leaves the claim to expire; the job can run again and reuse the same attempt number, so numbers stay contiguous. |
| Duplicate jobs | A duplicate job loses the atomic claim and completes without side effects, or is moved back to the committed `next_attempt_at`. |
| At-least-once | A worker whose lease expires during a request can still deliver the HTTP request; the result is discarded, so the delivery can happen twice. Receivers deduplicate by event ID (D15). |
| Out of scope | The 60-second sweeper (M2.4), manual retry (M2.5), and failure-test matrix (M2.6) remain open. |
| Next task | M2.3 — Failed state and DLQ. |

---

## M2.3 — Failed state and DLQ

*Goal:* Treat `failed` as a terminal state and the Dead Letter Queue, with no separate table, and expose the minimal delivery and attempt reads needed to inspect it.

*Done when:* An exhausted delivery is `failed` with 5 attempts and is readable.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Delivery ID validation | Zod UUID parsing for the path parameter; a malformed ID reports `validation_error` with the `id` issue path (D29) | `BackEnd/src/deliveries/read-delivery.ts` |
| 2 | Delivery representation | D34 detail shape: `id`, `event_id`, `endpoint_id`, `status`, `attempt_count`, `created_at`, `updated_at`; claim and ownership fields stay internal | `BackEnd/src/deliveries/read-delivery.ts` |
| 3 | Attempt representation | D34 attempt shape: `id`, `delivery_id`, `attempt_number`, `status_code`, `response_body`, `error`, `classification`, `created_at` | `BackEnd/src/deliveries/read-delivery.ts` |
| 4 | Delivery detail route | `GET /api/v1/deliveries/:id`, owner-scoped through the event and the endpoint; non-owned and unknown IDs return `404 not_found` (D7/D18) | `BackEnd/src/http/deliveries.ts` |
| 5 | Attempts view | `GET /api/v1/deliveries/:id/attempts` using the D34 list envelope and the D17 default window/order | `BackEnd/src/http/deliveries.ts` |
| 6 | Route wiring | Mounts both reads behind the existing `/deliveries` user-auth guard; the list route remains M4.2 | `BackEnd/src/http/router.ts` |
| 7 | Terminal-failed test | Proves a `failed` delivery is never claimed, sends no request, and writes no new attempt | `BackEnd/tests/worker/delivery-processor.test.ts` |
| 8 | API tests | Failed delivery with five attempts, in-flight status, empty attempts, cross-user and cross-owner 404, unknown ID, malformed ID, and auth | `BackEnd/tests/http/deliveries.test.ts` |
| 9 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Read contract

| Item | Behavior |
|------|----------|
| DLQ | A delivery with `failed` status is the DLQ; no separate table, endpoint, or status is added (D20) |
| Terminal state | `failed` and `success` are never claimable; the claim predicate keeps accepting only `pending` and `retrying` (D15) |
| Detail route | `GET /api/v1/deliveries/:id` returns `200` with the D34 delivery representation |
| Attempts route | `GET /api/v1/deliveries/:id/attempts` returns `200` with `{ data, pagination: { limit, offset, total } }` (D17/D34) |
| Attempt window | Defaults to `limit 20`, `offset 0` until M4.2 adds query parsing; a delivery can have at most 5 attempts |
| Attempt order | `created_at DESC, id DESC`, matching D17 |
| Ownership | Both reads require the delivery's event and endpoint to belong to the authenticated user (D7) |
| Non-owned and unknown | Both return `404 not_found` with the same generic message (D18) |
| Malformed ID | Returns `400 validation_error` with a details issue whose path is `id` (D29) |
| Authentication | Missing or invalid user keys return `401 unauthorized` through the existing route guard |
| Excluded fields | `user_id`, claim fields, `next_attempt_at`, `error_code`, and secret columns are not returned (D34) |
| Read-only | This slice adds no retry (`POST /deliveries/:id/retry`, M2.5) and no delivery list or filters (M4.2) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Exhausted delivery is readable | API test created a `failed` delivery with `attempt_count = 5` and five attempt rows, then requested the detail route | ✅ `200` with `status = failed` and `attempt_count = 5` |
| Attempt history is readable | Requested the attempts route for the same delivery | ✅ Five attempts with numbers 5–1 and total 5 |
| Attempt ordering follows D17 | Compared the returned attempt numbers | ✅ `[5, 4, 3, 2, 1]` |
| Response shapes match D34 | Asserted the exact key sets and values of the delivery and attempt bodies | ✅ No ownership, claim, `next_attempt_at`, or `error_code` fields |
| In-flight status | Read a `retrying` delivery with `attempt_count = 2` | ✅ `status = retrying`, `attempt_count = 2` |
| Empty attempts view | Read a delivery that had never been attempted | ✅ `data: []`, `pagination.total = 0` |
| Cross-user reads are hidden | Requested both routes with another user's key | ✅ Both `404 not_found` |
| Endpoint ownership is checked | Built a delivery whose event belonged to the caller but whose endpoint belonged to another user | ✅ `404 not_found` |
| Unknown ID | Requested a random UUID | ✅ Both routes `404 not_found` |
| Malformed ID | Requested `not-a-uuid` on both routes | ✅ Both `400 validation_error` with the `id` issue path |
| Auth required | Requested both routes without a key | ✅ Both `401 unauthorized` |
| Failed is terminal | Processor test ran a job for a `failed` delivery with five attempts | ✅ No request, no attempt, no delay, status unchanged |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 22 files, 225 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Run tests beside a dev worker | `$env:REDIS_URL='redis://localhost:6379/1'; npm test` |
| Read a delivery | `GET /api/v1/deliveries/<delivery-id>` with `Authorization: Bearer <user-key>` |
| Read its attempts | `GET /api/v1/deliveries/<delivery-id>/attempts` with `Authorization: Bearer <user-key>` |

### Notes

| Topic | Note |
|-------|------|
| No schema change | The DLQ is the existing `failed` status, so this slice added no migration, table, column, or index (D20). |
| Worker unchanged | Retry exhaustion and terminal classification already write `failed` in M2.2. This slice verifies that a failed row is never claimable rather than changing the processor. |
| Ordering | Attempts follow D17 (`created_at DESC, id DESC`); the attempt number remains visible so the history can be read in either direction. |
| `error_code` | The column is still recorded on every attempt, but D34's attempt representation does not include it, so the response omits it. |
| Pagination | The response uses the documented list envelope now; query parsing, filters, and the delivery list route arrive in M4.2. Because the retry budget caps a delivery at five attempts, the default window shows the whole history. |
| Ownership | Checking both the event and the endpoint matches D7 and prevents a reading path from trusting only one side of the relation. |
| Path validation | A malformed UUID is a request-validation failure (`400`), while a well-formed UUID that does not resolve for the caller is a missing resource (`404`). |
| Scope | Manual retry, the sweeper, and the failure-test matrix remain M2.4–M2.6; the full delivery list and query pagination remain M4.2. |
| Next task | M2.4 — Sweeper. |

---

## M2.4 — Sweeper

*Goal:* Recover committed deliveries whose BullMQ job never reached Redis or was lost, without creating duplicate jobs for deliveries that still have one.

*Done when:* Killing Redis or the queue after commit is recovered by the sweeper without duplicate jobs.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Sweep selection | Selects `pending`/`retrying` deliveries with attempts left, `updated_at` older than 60 seconds, and no live claim (D15) | `BackEnd/src/worker/delivery-sweeper.ts` |
| 2 | Existing-job suppression | Treats `waiting`, `delayed`, `active`, `prioritized`, and `waiting-children` as proof that a job exists and skips the delivery | `BackEnd/src/worker/delivery-sweeper.ts` |
| 3 | Terminal-job replacement | Removes `completed`, `failed`, and `unknown` job records before re-adding the deterministic `jobId` | `BackEnd/src/worker/delivery-sweeper.ts` |
| 4 | Backoff preservation | Re-adds a delivery with its remaining `next_attempt_at` delay instead of resetting the retry | `BackEnd/src/worker/delivery-sweeper.ts` |
| 5 | Periodic loop | Runs every 60 seconds, skips overlapping passes, unrefs the timer, and awaits an in-flight pass on close | `BackEnd/src/worker/delivery-sweeper.ts` |
| 6 | Runtime wiring | Starts the sweeper in the `worker` and `all` roles; `api` stays producer-only. Worker-only mode owns a queue connection for the sweeper | `BackEnd/src/runtime.ts` |
| 7 | Sweeper tests | Real PostgreSQL/Redis recovery plus fake-queue state matrices and the periodic loop | `BackEnd/tests/worker/delivery-sweeper.test.ts` |
| 8 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Sweeper contract

| Item | Behavior |
|------|----------|
| Interval | One pass every 60 seconds (D15) |
| Candidate rows | `status IN ('pending','retrying')` AND `attempt_count < 5` AND `updated_at < now() - 60 seconds` AND the claim lease is null or expired |
| Existing jobs | `waiting`, `delayed`, `active`, `prioritized`, and `waiting-children` suppress re-enqueue |
| Paused queue | Jobs stay in `waiting`, which suppresses re-enqueue |
| Terminal jobs | `completed`, `failed`, and `unknown`/missing do not suppress; existing terminal records are removed first |
| Job identity | Re-added with `jobId = delivery.id`, job name `deliver`, data `{ deliveryId }` (D15) |
| Backoff | A future `next_attempt_at` becomes the BullMQ delay; a due one enqueues immediately |
| Live claim | A delivery whose `claim_expires_at` is in the future is skipped even if its job looks stale |
| Exhausted rows | `attempt_count = 5` rows are never selected; terminal `success`/`failed` rows are never selected |
| Duplicate safety | The deterministic `jobId` collapses a race with another sweep or enqueue; an active job is left alone by its state |
| Roles | `worker` and `all` run the sweeper; `api` does not (D36) |
| Failure behavior | A failed pass reports and the next tick retries; overlapping passes are skipped |
| No schema change | The sweeper uses the existing delivery columns and indexes (D15) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Missing job is recovered | Aged a pending delivery whose BullMQ record did not exist, then ran one pass against real Redis | ✅ `scanned = 1`, `enqueued = 1`; job present and `waiting` |
| Missing record is re-added | Fake queue returned no job | ✅ `add` called with the delivery's deterministic `jobId` |
| Waiting jobs are not duplicated | Fake queue reported `waiting` | ✅ `enqueued = 0`; no remove, no add |
| Delayed jobs are not duplicated | Real Redis held a delayed job; fake matrix also covered `delayed` | ✅ One delayed job remained; `enqueued = 0` |
| Active/prioritized/children states suppress | Fake queue reported `active`, `prioritized`, and `waiting-children` | ✅ No remove, no add |
| Terminal records are replaced | Fake queue reported `completed`, `failed`, and `unknown` | ✅ Record removed once, then re-added with the same `jobId` |
| Live claim is skipped | Aged a delivery with a claim expiring in 30 seconds | ✅ `scanned = 0`; nothing added |
| Future backoff preserved | Aged a `retrying` delivery due in 30 seconds | ✅ Re-added with a positive delay no greater than 30 seconds |
| Due backoff enqueues now | Aged a `retrying` delivery whose `next_attempt_at` had passed | ✅ Added without a delay option |
| Exhausted and terminal rows ignored | Aged `failed`, `success`, and `attempt_count = 5` rows plus a recent pending row | ✅ `scanned = 0`; no adds |
| Periodic loop recovers | Started the sweeper with a 25 ms test interval against a missing job | ✅ Job recovered; `close()` stopped the loop and is idempotent |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 23 files, 241 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Run tests beside a dev worker | `$env:REDIS_URL='redis://localhost:6379/1'; npm test` |
| Run the worker with sweeper | `PROCESS_ROLE=worker npm run dev` (PowerShell: `$env:PROCESS_ROLE='worker'; npm run dev`) |
| Run everything with sweeper | `PROCESS_ROLE=all npm run dev` |

### Notes

| Topic | Note |
|-------|------|
| Trigger | The loop's first pass runs one interval after startup, so recovery after a restart completes within 60 seconds, matching D15. |
| Worker ownership | The sweeper is part of the worker role because it repairs the queue that the worker drains. In worker-only mode it opens its own BullMQ producer; `all` reuses the API's queue connection. |
| Terminal removal | Removal is best-effort. If another process moves the job between `getState` and `remove`, the following add collapses under the deterministic `jobId`. |
| Overlap | A pass is skipped while the previous one is still running, so a slow Redis cannot pile up sweeps. |
| Shutdown | `close()` clears the timer and awaits any in-flight pass. Full `SIGTERM` draining remains M5.3. |
| Errors | A failed pass is reported to stderr and the next tick retries; structured Pino logging and redaction arrive in M5.1. |
| Clock | Age, claim, and due-time decisions use PostgreSQL `now()` in the selection query; the remaining delay is computed in Node. |
| Duplicate deliveries | The sweeper prevents duplicate jobs, not duplicate HTTP attempts after a crash; delivery stays at-least-once (D15). |
| Scope | Manual retry remains M2.5 and the failure-test matrix remains M2.6. |
| Next task | M2.5 — Manual retry. |

---

## M2.5 — Manual retry

*Goal:* Let an operator retry a terminal `failed` delivery without losing the original failure evidence, by starting a fresh delivery cycle for the same event and endpoint.

*Done when:* A failed delivery can be retried to success; the original remains for audit.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Retry route | `POST /api/v1/deliveries/:id/retry` mounted behind the existing `/deliveries` user-auth guard (D6/D7) | `BackEnd/src/http/router.ts` |
| 2 | Retry handler | Validates the path UUID, loads the original with event/endpoint ownership scoping, rejects non-`failed` deliveries, creates the new delivery, and returns its ID (D7/D12/D18/D34) | `BackEnd/src/http/deliveries.ts` |
| 3 | Fresh delivery cycle | The new row uses the original `event_id` and `endpoint_id` with defaults `pending`, `attempt_count = 0`, no claim, and no `next_attempt_at` (D12/D15) | `BackEnd/src/http/deliveries.ts` |
| 4 | Queue enqueue | Enqueues the new delivery with the deterministic `jobId = delivery.id`; an enqueue failure is swallowed because the committed row is the source of truth and the sweeper recovers it (D15) | `BackEnd/src/http/deliveries.ts` |
| 5 | Response contract | `201` with `{ "delivery_id": "<uuid>" }`; the original delivery is never modified (D12/D34) | `BackEnd/src/http/deliveries.ts` |
| 6 | API tests | Success, original-audit preservation, non-failed conflict, cross-user and cross-owner `404`, unknown/malformed IDs, missing auth, and enqueue failure | `BackEnd/tests/http/deliveries.test.ts` |
| 7 | End-to-end test | Starts `PROCESS_ROLE=all`, seeds a failed delivery, calls the retry route, and waits for the new delivery to reach `success` through the real worker | `BackEnd/tests/integration/manual-retry.test.ts` |
| 8 | Test Redis isolation | Tests default to Redis database index `15` so a running dev worker cannot consume integration-test jobs from the shared queue | `BackEnd/tests/setup/env.ts`, `BackEnd/.env.example` |
| 9 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Manual-retry contract

| Item | Behavior |
|------|----------|
| Route | `POST /api/v1/deliveries/:id/retry` |
| Authentication | `Authorization: Bearer <user-key>`; missing or invalid credentials return `401 unauthorized` |
| Eligibility | Only a delivery whose current status is `failed` may be retried; `pending`, `retrying`, and `success` return `409 conflict` (D12/D18) |
| Ownership | The original delivery is readable only when both its event and its endpoint belong to the authenticated user (D7) |
| Non-owned and unknown | Return `404 not_found` with the same generic message, so ownership cannot be probed (D18) |
| Malformed ID | Returns `400 validation_error` with a details issue whose path is `id` (D29) |
| New delivery | Same `event_id` and `endpoint_id`, `status = pending`, `attempt_count = 0`, null claim fields, and null `next_attempt_at` (D12/D15) |
| Original delivery | Remains `failed` with its full attempt history; no field is updated (D12) |
| Enqueue | One BullMQ job for the new delivery with `jobId = delivery.id`; if Redis is unavailable the row is still committed and the sweeper recovers it (D15) |
| Enqueue failure | The request still returns `201` with the new delivery ID (D15) |
| Success response | `201` with `{ "delivery_id": "<uuid>" }` (D34) |
| No uniqueness constraint | Multiple deliveries may exist for the same event/endpoint pair, as D9 requires for retry history |
| No schema change | Reuses the existing delivery columns, claim columns, and indexes |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Failed delivery can be retried | Called the retry route for a `failed` delivery and read the new row | ✅ `201` with a new UUID; new row was `pending` with `attempt_count = 0` |
| New delivery targets the same event/endpoint | Compared the new row's `event_id` and `endpoint_id` with the original | ✅ Both matched |
| Original remains for audit | Re-read the original after the retry | ✅ Still `failed`, `attempt_count = 5`, with all five attempt rows |
| Non-failed deliveries are rejected | Tried `pending`, `retrying`, and `success` originals | ✅ All `409 conflict`; no new rows or jobs |
| Cross-user access is hidden | Called the route with another user's key | ✅ `404 not_found`; no new row or job |
| Endpoint ownership is checked | Built a delivery whose event belonged to the caller but whose endpoint belonged to another user | ✅ `404 not_found`; no new row or job |
| Unknown ID | Requested a random UUID | ✅ `404 not_found` |
| Malformed ID | Requested `not-a-uuid` | ✅ `400 validation_error` with the `id` issue path |
| Auth required | Called the route without a key | ✅ `401 unauthorized`; no new row |
| Queue failure does not lose the retry | Used a throwing enqueuer | ✅ `201` returned; the pending row was committed for the sweeper |
| Retry reaches success end-to-end | Integration test started the real API, worker, and sweeper against a loopback receiver | ✅ New delivery delivered the exact event payload and reached `success` with one attempt |
| Original stays failed end-to-end | Checked the original after the worker finished | ✅ Still `failed` with five attempts |
| Test isolation | Ran the suite with the default test Redis index | ✅ No dev-worker interference |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Suite result | `npm test` | ✅ 24 files, 249 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Retry a failed delivery | `POST /api/v1/deliveries/<delivery-id>/retry` with `Authorization: Bearer <user-key>` |
| Inspect the original | `GET /api/v1/deliveries/<original-delivery-id>` |
| Inspect the retry | `GET /api/v1/deliveries/<new-delivery-id>` and `GET /api/v1/deliveries/<new-delivery-id>/attempts` |

### Notes

| Topic | Note |
|-------|------|
| Conflict status | D12 says only failed deliveries are eligible but does not name an error; D18's canonical conflict response is `409 conflict`. |
| New row instead of reset | The original is never reset or reused, so the failed attempt history remains reviewable and the retry gets a fresh five-attempt budget (D12/D15). |
| Multiple rows per pair | No `(event_id, endpoint_id)` unique constraint exists, matching D9; each retry is a separate delivery with its own attempt history. |
| Ownership | Both the event and the endpoint are checked, consistent with the M2.3 read routes and D7. |
| Queue failure | The handler deliberately mirrors ingestion: commit first, enqueue second, and let the 60-second sweeper recover a lost job (D15). |
| Enqueue latency | The handler awaits the enqueue attempt but ignores its failure; a slow Redis delays the response without changing the outcome. |
| Test isolation | `TEST_REDIS_URL` defaults to `redis://localhost:6379/15`; a dev worker using the default database `0` can no longer steal test jobs. |
| Scope | The full delivery list, filters, and pagination remain M4.2; the failure-test matrix remains M2.6. |
| Next task | M2.6 — Failure tests. |

---

## M2.6 — Failure tests

*Goal:* Prove the documented failure matrix end to end: server down, timeouts, retryable and terminal HTTP results, duplicate jobs, and oversized response bodies, including backoff, retry class, final state, single execution, and the 4,096-byte read cap.

*Done when:* Tests pass.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Failure matrix suite | Six focused tests drive real PostgreSQL and loopback receivers through the M2.2 processor without mocking persistence | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 2 | Server down | Closes a loopback receiver, then runs the full five-attempt cycle and checks `network_error`, retryable classification, and final `failed` | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 3 | Timeout | Uses a receiver that never answers and a 50 ms request timeout; every attempt records `timeout`, `retryable`, and the final state is `failed` | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 4 | `5xx` | A `503` receiver produces five retryable attempts with the response body recorded, then `failed` | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 5 | Non-retryable `4xx` | A `422` receiver produces one `terminal` attempt, `failed` immediately, null `next_attempt_at`, and no delayed move | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 6 | Duplicate jobs | Two processors race the same failing delivery; exactly one request, one attempt, and one delayed reschedule occur | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 7 | Oversized response | A body four times the cap is stored as exactly the first 4,096 bytes with a successful classification | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 8 | Backoff assertions | Pins full jitter to `0.5` and checks the 500/1,000/2,000/4,000 ms schedule from `next_attempt_at - created_at` in each result transaction | `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 9 | Milestone record | Deliverables, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Failure-test contract

| Scenario | Expected result |
|----------|-----------------|
| Server down | `status_code` null, `error_code = network_error`, classification `retryable`; five attempts then `failed` (D11/D15/D26) |
| Timeout | `status_code` null, `error_code = timeout`, classification `retryable`; five attempts then `failed` (D11/D26) |
| `5xx` | `status_code` recorded, response body recorded, classification `retryable`; five attempts then `failed` (D11/D26) |
| Non-retryable `4xx` | `status_code` recorded, classification `terminal`; one attempt, `failed`, no retry (D11/D27) |
| Backoff | Attempts 1-4 schedule 1s/2s/4s/8s base slots with full jitter; attempt 5 clears `next_attempt_at` (D26) |
| Duplicate jobs | The D15 atomic claim allows one request and one attempt per live claim; the loser has no side effects |
| Oversized response | The stored `response_body` is exactly 4,096 bytes and the remainder is discarded (D25/D34) |
| Attempt numbering | Attempts are contiguous 1-5, assigned in the result transaction (D15) |
| Terminal state | `success` and `failed` are terminal; exhausted retryable deliveries end `failed` (D15) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Server down is retryable | Closed the receiver port, then ran all five attempts through the real claim | ✅ All five attempts `network_error`/`retryable`; delivery `failed`, `attempt_count = 5` |
| Timeout is retryable | Receiver never responded; each attempt timed out after the 50 ms override | ✅ All five attempts `timeout`/`retryable`; delivery `failed` |
| `5xx` is retryable | Receiver answered `503` with a body | ✅ All five attempts recorded `503`, response body, `retryable`; delivery `failed` |
| Non-retryable `4xx` stops immediately | Receiver answered `422` | ✅ One `terminal` attempt; `failed`, no delayed move |
| Backoff matches D26 | Pinned jitter to `0.5`; compared `next_attempt_at` with the attempt `created_at` inside each result transaction | ✅ Delays were approximately 500/1,000/2,000/4,000 ms |
| Duplicate jobs stay single-execution | Two processors ran concurrently against a slow failing receiver | ✅ One HTTP request, one attempt, one delayed reschedule; loser wrote nothing |
| Oversized body is capped | Receiver returned 16,384 bytes | ✅ Stored body was exactly 4,096 bytes; delivery `success` |
| Focused suite | `npx vitest run tests/worker/failure-scenarios.test.ts` | ✅ 1 file, 6 tests passed |
| Full suite | `npm test` | ✅ 25 files, 255 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Run only the failure matrix | `npx vitest run tests/worker/failure-scenarios.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|-------|------|
| Test-only slice | No production code changed; the tests verify behavior delivered by M2.1-M2.5. |
| Processor-level timing | Tests drive the processor directly so each attempt can be asserted and made due immediately; the BullMQ end-to-end retry path remains covered by `delivery-worker.test.ts`. |
| Backoff measurement | `next_attempt_at` and the attempt row commit in the same transaction, so the gap between them is the scheduled delay and does not depend on test runtime. |
| Server-down simulation | A loopback receiver is closed before delivery, producing a real `ECONNREFUSED` rather than a mocked network error. |
| Jitter injection | `retryRandom` is pinned to `0.5`, so the expected slots are exact without waiting for real backoff. |
| Duplicate jobs | The race uses two processor invocations rather than two BullMQ jobs because `jobId = delivery.id` prevents a second queued job; this exercises the same claim path a sweeper re-add or crashed-worker recovery produces. |
| Scope | SSRF and signature failure cases remain M3; full retry timing under a live queue remains covered by the existing worker tests. |
| Next task | M3.1 — Signature service. |

---

## M3.1 — Signature service

*Goal:* Sign every delivery so receivers can verify authenticity and integrity, using the documented timestamp-bound HMAC and the endpoint's complete signing secret.

*Done when:* An independent verifier accepts the request.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Signature service | Computes `HMAC-SHA256(secret, <unix-seconds> + "." + rawBody)` as lowercase hex and builds the three delivery headers (D13/D25) | `BackEnd/src/deliveries/signature.ts` |
| 2 | Delivery header wiring | Sends `X-Webhook-Event-Id`, `X-Webhook-Timestamp`, and `X-Webhook-Signature` with the exact stored `raw_payload`; the timestamp defaults to the current Unix second and is overridable in tests | `BackEnd/src/worker/delivery-request.ts` |
| 3 | Worker-only decryption | Loads `signing_secret_ciphertext`, decrypts it immediately before signing, and passes the plaintext only into the delivery request (D4) | `BackEnd/src/worker/delivery-processor.ts` |
| 4 | Master-key plumbing | Passes the startup `SECRET_ENCRYPTION_KEY` from runtime configuration into the worker processor | `BackEnd/src/runtime.ts`, `BackEnd/src/worker/delivery-worker.ts` |
| 5 | Signature unit tests | Exact vector, complete `whsec_` prefix, independent HMAC verification, lowercase-hex shape, header construction, body/secret/timestamp tampering, and invalid timestamps | `BackEnd/tests/deliveries/signature.test.ts` |
| 6 | Request tests | Verifies the timestamp and signature headers against an independent `createHmac` computation | `BackEnd/tests/worker/delivery-request.test.ts` |
| 7 | Processor and worker tests | Proves the worker decrypts the stored ciphertext, signs with the correct secret, and keeps existing delivery behavior intact | `BackEnd/tests/worker/delivery-processor.test.ts`, `BackEnd/tests/worker/delivery-worker.test.ts`, `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 8 | Independent full-path verifier | Recomputes the signature from the create-response secret and the exact received body; also proves a changed timestamp no longer matches | `BackEnd/tests/integration/full-path.test.ts` |
| 9 | Test secret fixture | Fixed 32-byte test master key shared by fixtures that encrypt and decrypt endpoint secrets | `BackEnd/tests/support/secrets.ts` |
| 10 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Signature contract

| Item | Behavior |
|------|----------|
| Algorithm | `HMAC-SHA256` |
| Signed message | `<unix-seconds>` + `"."` + exact `raw_payload` text |
| Secret bytes | Complete endpoint signing secret as UTF-8, including the `whsec_` prefix (D4/D13) |
| Output | Lowercase hex, 64 characters |
| Headers | `X-Webhook-Event-Id`, `X-Webhook-Timestamp`, `X-Webhook-Signature` (D13/D25) |
| Timestamp | Integer Unix seconds generated for each delivery attempt at send time |
| Body | The exact stored `raw_payload`; never re-serialized (D25) |
| Decryption boundary | The API only encrypts; the worker decrypts immediately before signing during normal runtime (D4) |
| Secret visibility | The plaintext secret is never sent in a header or logged |
| Replay bind | The timestamp is part of the MAC; the documented receiver tolerance is 300 seconds (D13) |
| Retries | Every attempt signs its own timestamp/body pair; no signature is reused |
| Rotation | v1 has no dual-secret window; rotation remains the M4.3 route (D4) |
| No schema change | Reuses the existing ciphertext and `secret_key_version` columns |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Documented signing string | Hard-coded independent vector for `whsec_test-secret`, timestamp `1700000000`, and body `{"hello":"world"}` matched `5485f863…d71dcc6` | ✅ Exact match |
| Complete secret is used | Recomputed with `test-secret` (no prefix) and compared | ✅ Different signature; prefix is part of the key |
| Lowercase hex output | Checked the signature shape | ✅ `^[0-9a-f]{64}$` |
| Header contract | Built headers through the service and captured them at a real receiver | ✅ Event ID, decimal timestamp, and signature present |
| Independent verifier accepts | Full-path test recomputed the signature from the create-response `signing_secret` and the exact received body | ✅ Received signature matched |
| Timestamp is bound | Recomputed the full-path signature with timestamp + 1 | ✅ Did not match |
| Body tampering | Changed the raw body in the unit test | ✅ Signature changed |
| Wrong secret | Signed with a different `whsec_` value | ✅ Signature changed |
| Worker decrypts and signs | Processor test decrypted the same fixture secret and verified the request signature independently | ✅ Matched |
| API does not decrypt | Inspected the create path; it only generates and encrypts; decryption is called from the worker processor | ✅ Runtime decryption is worker-only |
| Focused signature suite | `npx vitest run tests/deliveries/signature.test.ts` | ✅ 1 file, 6 tests passed |
| Full suite | `npm test` | ✅ 26 files, 261 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the signature unit suite | `npx vitest run tests/deliveries/signature.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Verify a delivery | Recompute `HMAC-SHA256(secret, timestamp + "." + body)` with the endpoint's `whsec_` secret and compare lowercase hex |

### Notes

| Topic | Note |
|-------|------|
| Fresh timestamp per attempt | `sendDeliveryRequest` computes the timestamp at send time, so a retry after a backoff signs a new timestamp rather than reusing a stale one. |
| Exact body | The worker already loads `raw_payload`; signing uses that same string that is sent as the request body, preserving byte-exact verification. |
| Test isolation | Tests use a fixed 32-byte master key (`tests/support/secrets.ts`) so fixture encryption and worker decryption agree; production still reads `SECRET_ENCRYPTION_KEY` from validated startup config. |
| M3.4 deferral | `WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300` is exported for the verifier, but freshness/replay window enforcement and the CLI verifier are M3.4. |
| Rotation | No dual-secret or master-key rotation logic was added; D4a remains an offline maintenance procedure and endpoint rotation remains M4.3. |
| Logging | The plaintext secret is not included in headers, attempts, errors, or logs. Structured redaction is still verified in M3.3/M5.1. |
| Scope | This slice adds signing only. SSRF validation is M3.2, the secret-handling audit is M3.3, and failure-case coverage is M3.5. |
| Next task | M3.2 — SSRF validator. |

---

## M3.2 — SSRF validator

*Goal:* Reject internal targets at endpoint creation and immediately before every delivery, and pin the delivery connection to the validated address so DNS cannot change underneath it.

*Done when:* `localhost`, `127.x`, `::1`, private ranges, link-local targets, mixed safe/blocked DNS answers, and `3xx` responses are rejected.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Address classifier | Normalizes IPv4, IPv6, IPv4-mapped, and IPv4-compatible addresses; blocks loopback, private, link-local, unspecified, zone IDs, and malformed values | `BackEnd/src/security/ssrf.ts` |
| 2 | Target resolver | Parses the URL, resolves every A/AAAA record with `dns.lookup(..., { all: true, verbatim: true })`, and fails closed on any blocked record (D14) | `BackEnd/src/security/ssrf.ts` |
| 3 | Pinned lookup | Returns only the validated address list to Node's socket lookup, honoring both callback shapes including `all: true` (D14) | `BackEnd/src/security/ssrf.ts` |
| 4 | Create validation | `POST /api/v1/endpoints` resolves and validates before storing; blocked answers return `400 ssrf_blocked`, DNS failure returns `400 validation_error` (D14/D31) | `BackEnd/src/http/endpoints.ts` |
| 5 | Delivery validation and pinning | Validates immediately before every delivery, keeps the original hostname for Host/SNI, connects only to a validated address, disables pooled sockets, and bounds DNS plus the request inside one deadline | `BackEnd/src/worker/delivery-request.ts` |
| 6 | Terminal SSRF classification | Delivery-time rejection records `status_code null`, `error_code ssrf_blocked`, `classification terminal`, and marks the delivery failed without a retry (D27/D31) | `BackEnd/src/worker/delivery-processor.ts` |
| 7 | Worker/runtime plumbing | Passes the SSRF dependency through the worker, runtime, and HTTP server without adding a production bypass | `BackEnd/src/worker/delivery-worker.ts`, `BackEnd/src/runtime.ts`, `BackEnd/src/server.ts` |
| 8 | Classifier unit tests | Covers every blocked IPv4/IPv6 range, mapped/compatible forms, zone IDs, malformed answers, mixed answers, and public addresses | `BackEnd/tests/security/ssrf.test.ts` |
| 9 | Request and create tests | Covers blocked targets, mixed DNS answers, DNS failure/timeout, Host preservation with a pinned address, and the create endpoint error contract | `BackEnd/tests/worker/delivery-request.test.ts`, `BackEnd/tests/http/endpoints.test.ts` |
| 10 | Delivery failure tests | Proves a blocked target becomes a terminal single-attempt failure and a `3xx` is terminal and never followed | `BackEnd/tests/worker/delivery-processor.test.ts`, `BackEnd/tests/worker/failure-scenarios.test.ts` |
| 11 | Test dependency | Test-only permissive classifier for loopback receivers plus a deterministic public resolver for create tests; production defaults are unchanged | `BackEnd/tests/support/ssrf.ts` |
| 12 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### SSRF contract

| Item | Behavior |
|------|----------|
| Create/update validation | Every endpoint URL is resolved and validated before it is stored (D14) |
| Pre-delivery validation | The stored URL is resolved and validated again immediately before each delivery (D14) |
| Resolver | `dns.promises.lookup(hostname, { all: true, verbatim: true })`; IP literals bypass DNS (D14) |
| Blocked IPv4 | `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0` |
| Blocked IPv6 | `::1`, `fc00::/7`, `fe80::/10`, `::` |
| Normalization | IPv4-mapped (`::ffff:0:0/96`) and IPv4-compatible (`::/96`) addresses are classified as their embedded IPv4 address; zone IDs and malformed answers are blocked |
| Mixed answers | If any A/AAAA record is blocked, the whole target is rejected; no safe record is selected |
| Create error | `400` with code `ssrf_blocked`, message `Endpoint URL is not allowed`, and only a category in `details` (D31) |
| DNS failure on create | `400 validation_error` with an issue on `url` (D14) |
| Delivery error | Attempt records `status_code null`, `error_code ssrf_blocked`, `classification terminal`; delivery becomes `failed` after one attempt (D27/D31) |
| Delivery DNS failure | Retryable `network_error`; a resolver that misses the shared deadline is also retryable (D14/D27) |
| Pinning | Custom `lookup` returns only validated addresses; the socket never performs a second DNS lookup |
| Host and SNI | Host stays the original hostname (bracketed for IPv6); TLS SNI stays the DNS hostname; an IP literal omits SNI and verifies the IP SAN |
| Socket reuse | `agent: false`, so a pooled socket is never reused across resolutions |
| Deadline | The 10-second deadline starts before DNS validation and bounds DNS, connect, TLS, upload, and response read |
| Address attempts | Node `autoSelectFamily` races the validated addresses within the shared deadline; no re-resolution |
| Redirects | Not followed; any `3xx` is a terminal failure and is never retried (D25/D27) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| `localhost` rejected | Created an endpoint with `http://localhost:4000` and `ALLOW_INSECURE_HTTP=true`; resolver returned `127.0.0.1` | ✅ `400 ssrf_blocked` |
| `127.x` rejected | Classifier and create tests used loopback answers | ✅ Blocked as `loopback` |
| `::1` rejected | IPv6 literal test bypassed the resolver and used the real classifier | ✅ Blocked as `loopback` |
| Private ranges rejected | Tested `10/8`, `172.16/12`, `192.168/16`, `fc00::/7` | ✅ Blocked as `private` |
| Link-local targets rejected | Tested `169.254/16` and `fe80::/10` | ✅ Blocked as `link-local` |
| Unspecified targets rejected | Tested `0.0.0.0` and `::` | ✅ Blocked as `unspecified` |
| Mixed safe/blocked answers rejected | Resolver returned a public IPv4 plus a private IPv4 | ✅ Fail-closed; no endpoint stored |
| IPv4-mapped/compatible forms | Tested `::ffff:127.0.0.1`, `::ffff:7f00:1`, `::127.0.0.1`, and public mapped addresses | ✅ Blocked or allowed according to the embedded address |
| DNS failure on create | Resolver threw | ✅ `400 validation_error` |
| Delivery blocked target | Worker ran against a loopback endpoint with the real classifier | ✅ One terminal `ssrf_blocked` attempt; status `failed` |
| Connection pinned | Custom lookup resolved `pinned.example` to the loopback receiver | ✅ Receiver saw `Host: pinned.example:<port>` and the original path |
| No DNS re-resolution | Pinned lookup returns the validated list; no resolver is called during connect | ✅ Covered by the pinned-connection test and lookup unit tests |
| `3xx` terminal | Receiver returned `302` to `sendDeliveryRequest` and the processor classified it | ✅ One terminal attempt; delivery `failed`; redirect not followed |
| Build | `npm run build` | ✅ Passed |
| Full suite | `npm test` | ✅ 27 files, 314 tests passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the SSRF unit suite | `npx vitest run tests/security/ssrf.test.ts` |
| Run the create endpoint suite | `npx vitest run tests/http/endpoints.test.ts` |
| Run the delivery request suite | `npx vitest run tests/worker/delivery-request.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|-------|------|
| Error details | Blocked create responses include only a category (`loopback`, `private`, `link-local`, `unspecified`, or `invalid`) and never the resolved address (D31). |
| Production default | The `ssrf` option is a dependency-injection seam for tests. No environment variable disables validation. |
| Update route | The validator is reusable and will be called again by the M4.3 `PATCH` handler; M3.2 only wires the existing create route. |
| DNS timeout | Delivery-time DNS is raced against the shared 10-second deadline. A resolver that misses it is recorded as a retryable `network_error` (D14/D27). |
| TLS | Certificate verification is never disabled. The pinned lookup changes only the socket address; Node still verifies the certificate against the original hostname or IP SAN. |
| Redirects | `http.request` does not follow redirects, so a `3xx` reaches the existing terminal classifier unchanged. |
| No schema change | Reuses the stored endpoint URL; no columns or migrations were added. |
| Next task | M3.3 — Secret handling audit. |

---

## M3.3 — Secret handling audit

*Goal:* Prove that endpoint signing secrets are encrypted at rest, returned only by create and (later) rotation, never present in endpoint read/update representations or error responses, and never written to logs.

*Done when:* A database dump and logs contain no plaintext secrets; GET, list, and PATCH responses omit them.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Shared endpoint representation | One allowlisted D34 serializer used by create and reusable by every future endpoint route; its input type excludes ciphertext, key version, soft-delete state, and owner | `BackEnd/src/endpoints/representation.ts` |
| 2 | Create route adoption | The create response is built only through the shared serializer, so the plaintext secret is added explicitly once and secret columns cannot be spread into the body | `BackEnd/src/http/endpoints.ts` |
| 3 | Redaction utility | D19 credential scrubbing for `whsec_`, `whk_`, `Bearer`, and `X-Bootstrap-Key` values in free-form messages | `BackEnd/src/security/redaction.ts` |
| 4 | Runtime log wiring | Startup, worker, sweeper, and CLI error output passes through the redactor until M5.1 replaces `console` with Pino | `BackEnd/src/main.ts`, `BackEnd/src/worker/delivery-worker.ts`, `BackEnd/src/worker/delivery-sweeper.ts`, `BackEnd/src/cli/provision.ts`, `BackEnd/src/cli/demo.ts` |
| 5 | At-rest audit | Creates a real endpoint and event, then serializes every application table and proves neither the plaintext signing secret nor the plaintext API key appears, while the ciphertext and API key hash do | `BackEnd/tests/security/secret-handling.test.ts` |
| 6 | Representation audit | Proves the shared serializer emits exactly the six D34 fields and drops ciphertext, key version, soft-delete, and owner even from a full Prisma row | `BackEnd/tests/security/secret-handling.test.ts` |
| 7 | Response audit | Proves create returns the secret once, later creates do not reveal earlier secrets, delivery reads omit it, the current read/update surface returns no secret, and internal errors never echo submitted or internal values | `BackEnd/tests/security/secret-handling.test.ts` |
| 8 | Log and config audit | Captures console output during create, forces a sweeper failure containing a secret, and checks startup validation errors never echo secret values | `BackEnd/tests/security/secret-handling.test.ts` |
| 9 | Redactor unit tests | Exact-format secrets, multiple secrets per message, header forms, lookalike markers, and ordinary text | `BackEnd/tests/security/redaction.test.ts` |
| 10 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Secret-handling contract

| Item | Behavior |
|------|----------|
| Signing secret at rest | AES-256-GCM ciphertext (`iv:tag:ciphertext`, base64url parts) only; no plaintext in any table (D4) |
| API key at rest | SHA-256 hash plus the 8-character prefix and last four characters only (D3) |
| Create response | The six D34 endpoint fields plus `signing_secret`, exactly once (D4/D34) |
| Rotation response | Same shape through the same helper; rotation itself is M4.3 (D4) |
| GET, list, PATCH | Use `toEndpointResponse`; never include `signing_secret`, ciphertext, `secret_key_version`, `deleted_at`, or `user_id` (D34) |
| Serializer input | Type-level allowlist: only the six public fields can be read, even when a full row is passed |
| Client-supplied secrets | Rejected by the strict create schema (and the M4.3 update schema); rejected values are not echoed (D4/D29) |
| Error responses | Internal messages and stack traces are never returned; a thrown error containing a secret produces the generic 500 body (D18) |
| Logs | Credential-shaped values are redacted from free-form runtime error messages; secrets are never interpolated into success-path logs |
| Startup config | Validation errors name the variable and the rule but never echo its value |
| Event payloads | Stored as plaintext JSONB plus `raw_payload` by design; they are user data, not credentials (D25) |
| No schema change | Reuses the existing ciphertext, key-version, and API key hash columns |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Database dump has no plaintext signing secret | Dumped `users`, `api_keys`, `endpoints`, `events`, `deliveries`, and `delivery_attempts` with `row_to_json` after a real create and ingestion | ✅ Secret absent; stored ciphertext present and decrypts to the returned secret |
| Database dump has no plaintext API key | Same dump, comparing against the provisioning result | ✅ Plaintext absent; SHA-256 hash present |
| Secret returned once on create | Inspected the create response keys | ✅ Exactly the six public fields plus `signing_secret` |
| Another create does not reveal it | Created a second endpoint and scanned its response | ✅ First secret absent |
| Read/update representations omit it | Passed a full row (ciphertext, version 3, soft-delete, owner) through the shared serializer | ✅ Exactly the six D34 fields; secret material and owner dropped |
| Current GET/list/PATCH surface | Requested list, detail, and PATCH with a valid key | ✅ `404` (M4.3 routes) and no secret in the bodies |
| Delivery reads omit it | Read the delivery detail and attempts endpoints for a real delivery | ✅ `200`; secret absent |
| Client-supplied secret is rejected and not echoed | Sent `signing_secret` on create | ✅ `400 validation_error`; submitted value absent from the body |
| Internal errors do not leak | Route that throws an error containing a generated signing secret | ✅ `500 internal_error` with the generic message; secret absent |
| Config errors do not echo values | Invalid `SECRET_ENCRYPTION_KEY` and a too-short `BOOTSTRAP_API_KEY` | ✅ Error names the rules; neither value appears |
| Create path does not log the secret | Spied on all console methods during a real create request | ✅ No captured call contained the secret |
| Runtime failure logs are redacted | Forced a sweeper query failure whose message contained a generated secret | ✅ Log contained `[REDACTED]`; the secret did not appear |
| Redactor unit contract | `npx vitest run tests/security/redaction.test.ts` | ✅ 1 file, 8 tests passed |
| Secret-handling audit suite | `npx vitest run tests/security/secret-handling.test.ts` | ✅ 1 file, 8 tests passed |
| Full suite | `npm test` | ✅ 29 files, 330 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the redactor unit suite | `npx vitest run tests/security/redaction.test.ts` |
| Run the secret-handling audit | `npx vitest run tests/security/secret-handling.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|-------|------|
| Audit is executable | The audit is a repeatable test suite, not a one-off manual review; it fails if a secret reaches a table, representation, response, or captured log. |
| No storage change | Signing secrets were already encrypted in M1.6; this slice adds the proof and the single safe representation path rather than new cryptography. |
| M4.3 deferral | GET, list, PATCH, and rotate-secret are M4.3. This slice locks the serializer they must use; the temporary `404` assertion becomes `200` plus the same no-secret assertion when those routes land. |
| Rotation | `toEndpointWithSecretResponse` is the only helper that adds `signing_secret`, so M4.3 can return it once after rotation without reintroducing secret columns. |
| Redactor scope | The helper is a defense-in-depth filter for free-form messages, not a license to log secrets. M5.1 applies the same D19 rules through Pino's field redaction. |
| Provisioning output | The CLI intentionally prints a newly generated API key once (`npm run provision`); that is operator output, not a runtime log. |
| Payloads | Event payloads remain plaintext by design so signatures stay byte-exact (D25); the audit targets credentials, not user data. |
| Request logs | No request logger exists yet, so request headers and bodies cannot reach logs before M5.1; the M5.1 tests must re-run this audit. |
| Next task | M3.4 — Verifier script. |

---

## M3.4 — Verifier script

*Goal:* Add `npm run verify-webhook` (the `scripts/verify-webhook` deliverable) so a captured delivery can be checked independently for signature authenticity, timestamp freshness, and tamper/replay behavior.

*Done when:* Bad signature, wrong secret, stale timestamp, and tampered body are rejected.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Signature verifier | Recomputes the D13 signing string directly with `node:crypto`, validates timestamp/signature shape, enforces a symmetric freshness window, and compares the HMAC with `timingSafeEqual` | `BackEnd/src/deliveries/verify-signature.ts` |
| 2 | Argument parser | Handles `--secret`/`--secret-file`/environment precedence, exact body sources, configurable tolerance and clock, JSON output, and help | `BackEnd/src/cli/verify-webhook-args.ts` |
| 3 | Verifier CLI | Reads the body/secret, prints a human or JSON result without echoing credentials, and uses distinct exit codes | `BackEnd/src/cli/verify-webhook.ts` |
| 4 | Self-test matrix | Runs real accept/reject cases: valid, boundary, bad signature, wrong secret, stale/future timestamp, tampered body/timestamp, and malformed signature | `BackEnd/src/cli/verify-webhook-self-test.ts` |
| 5 | npm script | `npm run verify-webhook` maps to the compiled-source CLI through `tsx` | `BackEnd/package.json` |
| 6 | Verifier unit tests | Covers the documented vector, case-insensitive hex, both freshness boundaries, replay expiry, future skew, wrong secret, tampered body/timestamp, malformed inputs, and custom tolerance | `BackEnd/tests/deliveries/verify-signature.test.ts` |
| 7 | Argument tests | Covers all input sources, defaults, conflicts, missing values, numeric validation, and unknown arguments | `BackEnd/tests/cli/verify-webhook-args.test.ts` |
| 8 | Self-test tests | Proves every matrix case reaches the expected verifier outcome | `BackEnd/tests/cli/verify-webhook-self-test.test.ts` |
| 9 | CLI behavior tests | Exercises valid, bad-signature, wrong-secret, stale, tampered-body, JSON, self-test, help, usage-error, and unreadable-file paths through the real CLI runner | `BackEnd/tests/cli/verify-webhook.test.ts` |
| 10 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md`, `Docs/decisions.md` |

### Verifier contract

| Item | Behavior |
|------|----------|
| Signed message | The same D13/D25 string as the sender: `HMAC-SHA256(secret, "<unix-seconds>.<rawBody>")`, lowercase hex |
| Secret | The complete endpoint signing secret as UTF-8, including the `whsec_` prefix |
| Secret sources | `--secret` wins over `--secret-file`, which wins over `WEBHOOK_SIGNING_SECRET`; using `--secret` and `--secret-file` together is an error |
| Body sources | `--body` is used exactly as supplied; `--body-file` is read as UTF-8 byte-for-byte with no trimming; stdin is read when neither is given |
| Signature shape | Exactly 64 hexadecimal characters; comparison is case-insensitive |
| Freshness | `abs(now - timestamp) <= tolerance`; default tolerance is 300 seconds; both stale and future timestamps are rejected |
| Verification order | Timestamp shape, signature shape, freshness, then constant-time MAC comparison |
| Failure codes | `invalid_timestamp`, `invalid_signature`, `stale_timestamp`, `future_timestamp`, `signature_mismatch` |
| Tampering | Changing the body, timestamp, or secret invalidates the MAC; the timestamp is part of the signed string |
| Replay | A captured request is rejected after the freshness window; within-window duplicates remain a receiver deduplication concern through `X-Webhook-Event-Id` (Details §8) |
| Output | Human-readable by default; `--json` prints `valid`, `code`, `message`, `timestamp_seconds`, `age_seconds`, and `tolerance_seconds` |
| Secret visibility | The secret is never printed, included in JSON, or echoed in an error message |
| Exit codes | `0` valid or self-test passed; `1` rejected or self-test failed; `2` invalid arguments or unreadable input |
| Dependencies | No database, Redis, HTTP request, or running application is required |
| Clock override | `--now <unix-seconds>` exists for deterministic tests and replay demonstrations; real use omits it |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Documented vector accepted | Ran the CLI with the M3.1 vector, `--secret-file`, `--body-file`, and `--now 1700000000` | ✅ `VALID webhook signature`, exit `0` |
| Bad signature rejected | Changed the first signature character to `0` | ✅ `REJECTED (signature_mismatch)`, exit `1` |
| Wrong secret rejected | Verified the vector with `whsec_wrong-secret` | ✅ `REJECTED (signature_mismatch)`, exit `1` |
| Stale timestamp rejected | Verified the same request at `--now 1700000301` | ✅ `REJECTED (stale_timestamp)` at 301 seconds, exit `1` |
| Tampered body rejected | Used a body file containing `{"hello":"tampered"}` | ✅ `REJECTED (signature_mismatch)`, exit `1` |
| Tampered timestamp rejected | Changed the timestamp to `1700000001` while keeping the signature for `1700000000` | ✅ `REJECTED (signature_mismatch)`, exit `1` |
| Future timestamp rejected | Self-test matrix case | ✅ `future_timestamp` |
| Malformed signature rejected | Self-test matrix case | ✅ `invalid_signature` |
| Freshness boundary accepted | Unit test signs timestamps exactly ±300 seconds from the clock | ✅ Both accepted |
| JSON result | Ran a bad-signature check with `--json` | ✅ `valid: false`, `code: signature_mismatch`, no secret |
| Secret file trimming | Secret file ended with a newline and verified successfully | ✅ Trailing newline ignored |
| Body file exactness | Body was read without trimming and matched the signed text | ✅ Valid only with the exact body |
| Self-test matrix | `npm run verify-webhook -- --self-test` | ✅ 9/9 cases behaved as expected |
| Focused verifier suites | `npx vitest run tests/deliveries/verify-signature.test.ts tests/cli/verify-webhook-args.test.ts tests/cli/verify-webhook-self-test.test.ts tests/cli/verify-webhook.test.ts` | ✅ 4 files, 32 tests passed |
| Full suite | `npm test` | ✅ 33 files, 362 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the accept/reject matrix | `npm run verify-webhook -- --self-test` |
| Verify a captured request | `npm run verify-webhook -- --secret-file secret.txt --timestamp 1700000000 --signature 5485f863…d71dcc6 --body-file body.json` |
| Verify with the env secret | `WEBHOOK_SIGNING_SECRET=whsec_... npm run verify-webhook -- --timestamp <unix> --signature <hex> --body-file body.json` (set `$env:WEBHOOK_SIGNING_SECRET` in PowerShell) |
| Machine-readable result | Add `--json` to any verification command |
| Run the verifier unit suite | `npx vitest run tests/deliveries/verify-signature.test.ts` |
| Run the argument suite | `npx vitest run tests/cli/verify-webhook-args.test.ts` |
| Run the CLI behavior suite | `npx vitest run tests/cli/verify-webhook.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

`--body-file` is the safest body source. If you pipe the body instead, the pipeline must be byte-exact: a trailing newline changes the signed string. A PowerShell text pipeline can add one, so use `cmd` on Windows or redirect stdin on POSIX:

```powershell
cmd /c "type body.json | npx tsx src/cli/verify-webhook.ts --secret-file secret.txt --timestamp <unix> --signature <hex>"
```

```bash
npx tsx src/cli/verify-webhook.ts --secret-file secret.txt --timestamp <unix> --signature <hex> < body.json
```

### Notes

| Topic | Note |
|-------|------|
| Independent by construction | The verifier recomputes the HMAC directly with `node:crypto` and does not import the sender's signer, API, worker, or database; it needs only the captured secret, timestamp, signature, and exact body. |
| Stateless replay model | Freshness limits the useful replay window. The receiver still deduplicates repeated event IDs, because a valid request can legitimately be retried inside the 300-second window. |
| Exact bodies | Shell quoting can alter JSON; prefer `--body-file` or a byte-exact stdin redirect. Whitespace and newlines are significant, and a PowerShell text pipeline can add a trailing newline. |
| Secret handling | `--secret-file` and `WEBHOOK_SIGNING_SECRET` avoid putting the signing secret in the process list; the verifier never writes it to output. |
| Hex case | Uppercase hex is accepted and normalized before the constant-time comparison; senders still emit lowercase hex. |
| Clock override | `--now` makes stale/future and replay demonstrations deterministic; it changes only the verifier's reference clock. |
| No runtime change | No API route, worker behavior, schema, or migration changed in this slice. |
| Next task | M3.5 — Security tests. |

---

## M3.5 — Security tests

*Goal:* Prove the security contract adversarially: SSRF ranges, mixed safe/blocked DNS answers, pinned connections that preserve Host and TLS SNI, redirects that are never followed, and signature tampering, wrong secrets, and replay windows.

*Done when:* Tests pass.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Adversarial delivery matrix | One focused suite drives the real delivery client and verifier through the whole M3 security contract without mocking transport behavior | `BackEnd/tests/security/security-scenarios.test.ts` |
| 2 | SSRF range matrix | Loopback, private, link-local, unspecified, IPv4/IPv6 literal, IPv4-mapped, and IPv4-compatible targets all return `ssrf_blocked` before connecting | `BackEnd/tests/security/security-scenarios.test.ts` |
| 3 | Hostname resolution block | `localhost` resolved to `127.0.0.1` is rejected by the real classifier | `BackEnd/tests/security/security-scenarios.test.ts` |
| 4 | Mixed DNS answers | Public/private IPv4, public/loopback IPv6, and public IPv4 plus link-local IPv6 answer sets all fail closed | `BackEnd/tests/security/security-scenarios.test.ts` |
| 5 | Pinned Host | The socket connects to the validated IP while the receiver sees the original hostname, port, and path | `BackEnd/tests/security/security-scenarios.test.ts` |
| 6 | Pinned TLS SNI | A real loopback TLS server observes the original hostname in the ClientHello while the socket is pinned to loopback | `BackEnd/tests/security/security-scenarios.test.ts` |
| 7 | IP-literal SNI | An HTTPS target that is an IP literal sends no SNI | `BackEnd/tests/security/security-scenarios.test.ts` |
| 8 | Redirect safety | A `302` is returned to the caller and the destination receiver is never contacted | `BackEnd/tests/security/security-scenarios.test.ts` |
| 9 | Signature integrity | A real delivered request is accepted by the independent verifier; a tampered payload, tampered timestamp, or wrong secret is rejected | `BackEnd/tests/security/security-scenarios.test.ts` |
| 10 | Replay windows | A capture is rejected as `stale_timestamp` after the 300-second window and as `future_timestamp` before its signed clock | `BackEnd/tests/security/security-scenarios.test.ts` |
| 11 | TLS SNI recorder | Loopback TLS helper that records ClientHello server names and closes its sockets; it presents no certificate and never weakens client verification | `BackEnd/tests/support/tls-receiver.ts` |
| 12 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Security-test contract

| Item | Behavior |
|------|----------|
| SSRF timing | Target resolution and classification happen before any socket is opened (D14) |
| Blocked IPv4 | `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0` |
| Blocked IPv6 | `::1`, `fc00::/7`, `fe80::/10`, `::` |
| Normalized forms | IPv4-mapped (`::ffff:0:0/96`) and IPv4-compatible (`::/96`) addresses inherit the embedded IPv4 result |
| Mixed answers | Any blocked A/AAAA record rejects the whole target; there is no safe-record selection |
| Delivery error | A blocked delivery returns `ssrf_blocked`, records a terminal attempt, and is never retried (D27/D31) |
| Pinned address | The socket connects only to the validated address list; the resolver is not consulted again during connect |
| Host | The original hostname, including a non-default port, is sent in the `Host` header |
| TLS SNI | The original DNS hostname is sent as SNI; an IP literal omits SNI and verifies the IP SAN |
| Redirects | No `3xx` is followed; the response is returned and the destination is never contacted (D25/D27) |
| Signature | `HMAC-SHA256(secret, "<unix-seconds>.<rawBody>")` is accepted by the independent verifier |
| Tampering | Changing the payload or timestamp inside the freshness window produces `signature_mismatch` |
| Wrong secret | A receiver using a different `whsec_` value produces `signature_mismatch` |
| Replay | A capture used after the 300-second window produces `stale_timestamp`; one used before its signed clock produces `future_timestamp` |
| No runtime change | This slice adds tests and a test helper only; production code, schema, and migrations are unchanged |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| SSRF ranges blocked | Sent deliveries to 17 loopback, private, link-local, unspecified, mapped, and compatible literal targets | ✅ Every result was `ssrf_blocked`; no connection was opened |
| Resolved loopback blocked | Resolved `localhost` to `127.0.0.1` through the real classifier | ✅ `ssrf_blocked` |
| Mixed IPv4 answers | Public `93.184.216.34` plus private `10.0.0.7` | ✅ Fail-closed `ssrf_blocked` |
| Mixed IPv6 answers | Public `2606:2800:...` plus loopback `::1` | ✅ Fail-closed `ssrf_blocked` |
| Mixed address families | Public IPv4 plus link-local `fe80::1` | ✅ Fail-closed `ssrf_blocked` |
| Pinned Host preserved | Resolved `pinned.example` to loopback and read the request at a loopback receiver | ✅ Host was `pinned.example:<port>`; path and body matched |
| Pinned TLS SNI preserved | `pinned.example` pinned to loopback; a real TLS server recorded the ClientHello | ✅ SNI was `pinned.example`, not the IP |
| IP-literal SNI omitted | HTTPS target `https://127.0.0.1:<port>` with a permissive test classifier | ✅ TLS server recorded no SNI |
| Redirect not followed | `302` pointed at a second loopback receiver | ✅ Caller saw `302`; destination received zero requests |
| Genuine delivery accepted | Captured the signed request at a loopback receiver and verified it independently | ✅ `valid: true`; event ID, timestamp, and lowercase-hex signature matched |
| Tampered payload rejected | Changed the delivered body inside the freshness window | ✅ `signature_mismatch` |
| Tampered timestamp rejected | Incremented the delivered timestamp inside the freshness window | ✅ `signature_mismatch` |
| Wrong secret rejected | Verified the genuine capture with `whsec_wrong-secret` | ✅ `signature_mismatch` |
| Replay rejected | Verified the capture 301 seconds after its timestamp | ✅ `stale_timestamp` |
| Future capture rejected | Verified the capture 301 seconds before its timestamp | ✅ `future_timestamp` |
| Focused security suite | `npx vitest run tests/security/security-scenarios.test.ts` | ✅ 1 file, 26 tests passed |
| Existing security suites | SSRF, signature, verifier, and secret-handling suites ran in the full suite | ✅ Passed |
| Full suite | `npm test` | ✅ 34 files, 388 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the adversarial security suite | `npx vitest run tests/security/security-scenarios.test.ts` |
| Run the supporting SSRF suite | `npx vitest run tests/security/ssrf.test.ts` |
| Run the signature and verifier suites | `npx vitest run tests/deliveries/signature.test.ts tests/deliveries/verify-signature.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|-------|------|
| Test-only slice | No production code changed; the suite verifies behavior delivered by M3.1–M3.4. |
| SNI observation | The TLS recorder presents no certificate, so the handshake fails immediately after the ClientHello. SNI is sent before certificate verification, so recording it proves hostname preservation without disabling certificate checks or adding a test-only bypass. |
| Handshake failure classification | The expected handshake failure is a retryable `network_error`, which is the correct transport outcome for an unreachable or untrusted TLS peer; the test asserts the code rather than the message. |
| Host coverage | The existing `delivery-request` pinned-connection test already covered `Host`; this slice repeats it with the security framing so the M3.5 evidence is self-contained. |
| Redirect classification | This suite proves the transport never follows a `3xx`; the terminal single-attempt delivery outcome is already proven by `failure-scenarios.test.ts`. |
| Signature tests | The payload is captured from the real sender and checked by the independent verifier, so a bug in signing or verification cannot hide behind a shared fixture. |
| Replay model | Freshness limits the useful replay window; within-window duplicates remain a receiver deduplication concern through `X-Webhook-Event-Id` (Details §8). |
| TLS helper | `tests/support/tls-receiver.ts` binds loopback only, records ClientHello names, ignores expected handshake errors, and destroys open sockets on close. |
| Test runtime | All targets in the SSRF matrix are rejected before network I/O; the only real sockets are the loopback receiver and TLS recorder, so the suite stays fast and offline. |
| Next task | M4.1 — Event reads. |

---

## M4.1 — Event reads

*Goal:* Expose `GET /api/v1/events` and `GET /api/v1/events/:id` with owner scoping, D17 pagination, and the D34 event representation.

*Done when:* Users see only their own events.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Event read parsing | D17 `limit`/`offset` validation (defaults 20/0, max 100), UUID path parsing, and the D34 serializer | `BackEnd/src/events/read-event.ts` |
| 2 | Event list handler | `GET /api/v1/events`: owner filter from the verified key, `created_at DESC, id DESC`, list envelope, and unpaginated `total` | `BackEnd/src/http/events.ts` |
| 3 | Event detail handler | `GET /api/v1/events/:id`: owner-scoped lookup with a uniform `404` for other users | `BackEnd/src/http/events.ts` |
| 4 | Routes | Both reads mounted under the existing `/events` user-auth guard | `BackEnd/src/http/router.ts` |
| 5 | Read tests | Ownership, ordering, pagination window/total, empty list, validation, malformed IDs, and auth | `BackEnd/tests/http/events.test.ts` |
| 6 | Auth regression | The existing "valid key reaches a user data route" assertion now expects the list handler's `200` | `BackEnd/tests/http/auth.test.ts` |
| 7 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Event-read contract

| Item | Behavior |
|------|----------|
| Authentication | A user API key is required; a missing or invalid key returns `401` and the bootstrap key returns `403` |
| Ownership | `userId` is derived from the authenticated key; another user's event returns the same `404 not_found` as a missing event |
| Representation | `id`, `type`, `payload`, `created_at`; `user_id` and `raw_payload` are never selected or returned (D34) |
| List order | `created_at DESC, id DESC`, matching D17 |
| Pagination | `limit` defaults to 20 and is capped at 100; `offset` defaults to 0; the response reports the requested window and the unpaginated `total` |
| Envelope | `{ "data": [...], "pagination": { "limit", "offset", "total" } }`; an empty result is `data: []` with `total: 0` (D34) |
| Query validation | Non-integer, zero/negative, or over-limit values return `400 validation_error` through the shared Zod handler (D18/D29) |
| Path validation | A non-UUID `:id` returns `400 validation_error` before any database read (D29) |
| Timestamps | `created_at` is an ISO 8601 UTC string (D34) |
| Payload | The stored JSONB value is returned as parsed JSON; `raw_payload` stays internal for byte-exact signing |
| No schema change | No Prisma model or migration changed; the existing `[userId, createdAt DESC]` index serves the list |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Only own events listed | Created three events for the caller and one for another user | ✅ Another user's event was absent; the caller's three were returned |
| Newest-first ordering | Events created at `base`, `base+1s`, `base+2s` | ✅ Returned `base+2s`, `base+1s`, `base` |
| D34 event shape | Checked every list item and the detail body | ✅ Exactly `id`, `type`, `payload`, `created_at`; no `user_id` or `raw_payload` |
| List envelope and total | Five events, `?limit=2&offset=1` | ✅ Returned the second and third newest with `pagination {limit: 2, offset: 1, total: 5}` |
| Past-the-end page | Same data set with `?limit=2&offset=10` | ✅ `data: []`, `total: 5` |
| Empty list | Caller with no events | ✅ `{ data: [], pagination: { limit: 20, offset: 0, total: 0 } }` |
| Query validation | `limit=0`, `limit=101`, `limit=2.5`, `limit=abc`, `offset=-1`, `offset=1.5` | ✅ Every case returned `400 validation_error` |
| Detail read | Fetched an owned event by ID | ✅ `200` with the matching D34 representation |
| Cross-user and unknown detail | Fetched the owner's event with another user's key and a random UUID | ✅ Both returned identical `404 not_found` bodies |
| Malformed ID | Fetched `/api/v1/events/not-a-uuid` | ✅ `400 validation_error` |
| Auth modes | Called the list without a key and with the bootstrap key | ✅ `401 unauthorized` and `403 forbidden` |
| Focused suite | `npx vitest run tests/http/events.test.ts` | ✅ 1 file, 32 tests passed |
| Auth regression suite | `npx vitest run tests/http/auth.test.ts tests/http/events.test.ts` | ✅ 2 files, 43 tests passed |
| Full suite | `npm test` | ✅ 34 files, 402 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Run the event-read suite | `npx vitest run tests/http/events.test.ts` |
| Run the auth regression suite | `npx vitest run tests/http/auth.test.ts tests/http/events.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|-------|------|
| Scope | This slice adds reads only; delivery list/filters (M4.2) and endpoint management (M4.3) remain open. |
| Owner source | The user ID comes from the stored API-key row resolved by the auth middleware; no query or path field can override it. |
| Stable ordering | `id DESC` is the tiebreaker when timestamps collide, so pages do not shuffle between requests (D17). |
| List query parser | Only `limit` and `offset` are documented; other query parameters are ignored rather than rejected. |
| Total cost | The list runs `findMany` and `count` concurrently under the same owner filter; both use the existing index. |
| Raw payload | `raw_payload` is intentionally not exposed because it is the signing input, not part of the public event contract (D34). |
| Payload fidelity | PostgreSQL JSONB may reorder object keys; the API returns the parsed JSON value, while byte-exact signing keeps using `raw_payload` (D28). |
| Route order | `/events` and `/events/:id` are distinct Express routes, so the detail route cannot shadow the list. |
| Next task | M4.2 — Delivery reads. |

---

## M4.2 — Delivery reads

*Goal:* Expose `GET /api/v1/deliveries` with D17 pagination and the documented status filter, complete both existing delivery reads with query windows, and keep owner scoping verified through the event and endpoint.

*Done when:* Status, history, and ordering are correct; cross-user reads return `404`.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Delivery query parsing | D17 `limit`/`offset` validation (defaults 20/0, max 100), the documented `status` filter with D10 statuses, UUID path parsing, and the D34 serializers | `BackEnd/src/deliveries/read-delivery.ts` |
| 2 | Delivery list handler | `GET /api/v1/deliveries`: owner filter from the verified key through both the event and the endpoint, optional status filter, `created_at DESC, id DESC`, list envelope, and unpaginated `total` | `BackEnd/src/http/deliveries.ts` |
| 3 | Attempts pagination | `GET /api/v1/deliveries/:id/attempts` now accepts and reports the documented `limit`/`offset` window | `BackEnd/src/http/deliveries.ts` |
| 4 | Route wiring | Mounts the delivery list under the existing `/deliveries` user-auth guard; detail, attempts, and retry stay unchanged | `BackEnd/src/http/router.ts` |
| 5 | Delivery read tests | Ownership, ordering, status filter, pagination window/total, empty list, validation, and auth for the list; attempts window and validation | `BackEnd/tests/http/deliveries.test.ts` |
| 6 | Auth regression | The existing "valid key reaches a user data route" assertion now also expects the delivery list's `200` | `BackEnd/tests/http/auth.test.ts` |
| 7 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Delivery-read contract

| Item | Behavior |
|------|----------|
| Authentication | A user API key is required; a missing or invalid key returns `401` and the bootstrap key returns `403` |
| Ownership | `userId` is derived from the authenticated key and must match both the delivery's event and its endpoint; another user's delivery is absent from the list and returns `404` on detail |
| Representation | Delivery `id`, `event_id`, `endpoint_id`, `status`, `attempt_count`, `created_at`, `updated_at`; claim and ownership fields are never selected or returned (D34) |
| Attempt representation | `id`, `delivery_id`, `attempt_number`, `status_code`, `response_body`, `error`, `classification`, `created_at`; `error_code` stays internal (D34) |
| List order | `created_at DESC, id DESC`, matching D17 |
| Status filter | `status` accepts `pending`, `success`, `retrying`, or `failed` case-sensitively and is applied before pagination; any other value returns `400 validation_error` (D10/D17/D29) |
| Pagination | `limit` defaults to 20 and is capped at 100; `offset` defaults to 0; both the delivery list and the attempts view report the requested window and the unpaginated `total` |
| Envelope | `{ "data": [...], "pagination": { "limit", "offset", "total" } }`; an empty or fully filtered result is `data: []` with the matching `total` (D34) |
| Query validation | Non-integer, zero/negative, or over-limit values return `400 validation_error` through the shared Zod handler (D18/D29) |
| Attempt window | `limit 1-100` (default 20) and `offset >= 0` (default 0); attempts keep `created_at DESC, id DESC` and `total` is the delivery's full attempt count |
| Path validation | A non-UUID `:id` returns `400 validation_error` before any database read (D29) |
| Timestamps | `created_at` and `updated_at` are ISO 8601 UTC strings (D34) |
| No schema change | No Prisma model or migration changed; the existing event, endpoint, and status indexes serve the filters |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Only own deliveries listed | Created three deliveries for the caller and one for another user | ✅ Another user's delivery was absent; the caller's three were returned |
| Newest-first ordering | Deliveries created at `base`, `base+1s`, `base+2s` | ✅ Returned `base+2s`, `base+1s`, `base` |
| D34 delivery shape | Checked every list item and the detail body | ✅ Exactly `id`, `event_id`, `endpoint_id`, `status`, `attempt_count`, `created_at`, `updated_at` |
| Status filter | Filtered `pending`, `failed`, and `success` across five owned deliveries | ✅ Each filter returned only matching rows with the filtered `total` (`pending` 2, `failed` 1, `success` 1) |
| Dual ownership | Built a delivery whose event belonged to the caller but whose endpoint belonged to another user | ✅ The delivery was absent from both users' lists (`total: 0`) |
| List envelope and total | Five deliveries, `?limit=2&offset=1` | ✅ Returned the second and third newest with `pagination {limit: 2, offset: 1, total: 5}` |
| Past-the-end page | Same data set with `?limit=2&offset=10` | ✅ `data: []`, `total: 5` |
| Empty list | Caller with no deliveries | ✅ `{ data: [], pagination: { limit: 20, offset: 0, total: 0 } }` |
| List query validation | `limit=0`, `limit=101`, `limit=2.5`, `limit=abc`, `offset=-1`, `offset=1.5` | ✅ Every case returned `400 validation_error` |
| Status validation | `status=unknown`, `status=Pending`, and `status=pending,failed` | ✅ Every case returned `400 validation_error` with the `status` issue path |
| Attempts window | Five attempts, `?limit=2&offset=1` | ✅ Returned attempts 4 and 3 with `pagination {limit: 2, offset: 1, total: 5}` |
| Attempts past-the-end | Same delivery with `?limit=2&offset=10` | ✅ `data: []`, `total: 5` |
| Attempts query validation | Same six invalid `limit`/`offset` cases | ✅ Every case returned `400 validation_error` |
| Cross-user and unknown detail | Existing detail and attempts tests with another user's key and a random UUID | ✅ Both returned identical `404 not_found` bodies |
| Malformed ID | Existing detail and attempts tests with `not-a-uuid` | ✅ Both returned `400 validation_error` |
| Auth modes | Called the list without a key and with the bootstrap key | ✅ `401 unauthorized` and `403 forbidden` |
| Focused suite | `npx vitest run tests/http/deliveries.test.ts` | ✅ 1 file, 37 tests passed |
| Auth regression suite | `npx vitest run tests/http/auth.test.ts tests/http/deliveries.test.ts` | ✅ 2 files, 48 tests passed |
| Full suite | `npm test` | ✅ 34 files, 424 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Run the delivery-read suite | `npx vitest run tests/http/deliveries.test.ts` |
| Run the auth regression suite | `npx vitest run tests/http/auth.test.ts tests/http/deliveries.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| List deliveries | `GET /api/v1/deliveries?status=failed&limit=20&offset=0` with `Authorization: Bearer <user-key>` |
| Read attempts | `GET /api/v1/deliveries/<delivery-id>/attempts?limit=20&offset=0` with `Authorization: Bearer <user-key>` |

### Notes

| Topic | Note |
|-------|------|
| Scope | This slice completes delivery reads; endpoint management (M4.3), API-key management (M4.4), and Postman (M4.5) remain open. |
| Documented filter only | D17 names delivery status as the filter, so `status` is the only query filter added; `event_id` and `endpoint_id` are not documented query parameters in v1. |
| Unknown query parameters | Other query parameters are ignored rather than rejected, matching the M4.1 event list. |
| Dual ownership | Requiring both the event and the endpoint to belong to the caller prevents a read path from trusting only one side of the relation (D7). |
| Status values | The filter uses the D10 statuses and is case-sensitive, so a typo fails validation instead of silently returning an empty page. |
| Attempts total | The nested `_count` reports every attempt for the delivery even when the requested window is smaller; the retry budget caps it at five. |
| Index use | The existing `deliveries(event_id)`, `deliveries(endpoint_id)`, and `deliveries(status, updated_at)` indexes serve the filters; v1 volume does not require a new ordering index, so no migration was added. |
| Route order | `/deliveries` and `/deliveries/:id` are distinct Express routes, so the detail route cannot shadow the list. |
| Next task | M4.3 — Endpoint management. |

---

## M4.3 — Endpoint management

*Goal:* Complete the endpoint resource with owner-scoped list, detail, partial update, secret rotation, and soft delete, while keeping signing secrets out of every read path.

*Done when:* Full endpoint CRUD and secret rotation work.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Shared endpoint validation | URL shape/transport rules and event-type normalization extracted so create and update enforce D29/D30 identically | `BackEnd/src/endpoints/validation.ts` |
| 2 | Update request validation | Partial `PATCH` body with optional `url`, `is_active`, and `event_types`; `.strict()` rejects secrets, ownership, and server-managed fields | `BackEnd/src/endpoints/update-endpoint.ts` |
| 3 | Endpoint query and path parsing | D17 `limit`/`offset` defaults and bounds plus UUID path validation with the `id` issue path | `BackEnd/src/endpoints/read-endpoint.ts` |
| 4 | Endpoint list and detail | `GET /api/v1/endpoints` with owner scope, soft-delete exclusion, `created_at DESC, id DESC`, and the D34 list envelope; `GET /api/v1/endpoints/:id` with 404 for missing, non-owned, or deleted rows | `BackEnd/src/http/endpoints.ts` |
| 5 | Endpoint update | `PATCH /api/v1/endpoints/:id` re-runs the D14/D31 SSRF check against the effective URL and returns only the D34 representation | `BackEnd/src/http/endpoints.ts` |
| 6 | Secret rotation | `POST /api/v1/endpoints/:id/rotate-secret` generates a new secret, replaces the stored ciphertext, keeps the master-key version, and returns the plaintext exactly once | `BackEnd/src/http/endpoints.ts` |
| 7 | Soft delete | `DELETE /api/v1/endpoints/:id` sets `deleted_at` and `is_active = false`, returns 204, and leaves delivery history intact | `BackEnd/src/http/endpoints.ts` |
| 8 | Route wiring | Mounts all five routes behind the existing `/endpoints` user-auth guard | `BackEnd/src/http/router.ts` |
| 9 | Endpoint management tests | List/detail ownership, pagination, validation, update rules, SSRF re-check, rotation secrecy, soft-delete retention, auth, and `404` behavior | `BackEnd/tests/http/endpoints.test.ts` |
| 10 | Regression updates | Auth pass-through now expects the endpoint list `200`; the secret-handling audit expects the completed read/update routes to return `200` without a secret | `BackEnd/tests/http/auth.test.ts`, `BackEnd/tests/security/secret-handling.test.ts` |
| 11 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Endpoint-management contract

| Item | Behavior |
|------|----------|
| Authentication | User API key required; missing/invalid returns `401`, bootstrap key returns `403` |
| Ownership | `userId` comes from the authenticated key; another user's endpoint is absent from lists and returns `404` on detail, update, rotate, and delete (D7/D18) |
| Soft delete | Lists, detail, update, rotation, and fan-out exclude `deleted_at` rows; the row itself is retained (D16) |
| List | `created_at DESC, id DESC` with D17 `limit` 1–100 (default 20) and `offset >= 0` (default 0); envelope `{ data, pagination: { limit, offset, total } }` (D17/D34) |
| Representation | `id`, `url`, `is_active`, `event_types`, `created_at`, `updated_at`; secret, ciphertext, key version, owner, and `deleted_at` are never returned (D34) |
| PATCH fields | `url`, `is_active`, and `event_types` are writable; unknown fields, `user_id`, `id`, secret fields, `secret_key_version`, `deleted_at`, and timestamps are rejected with `400 validation_error` (D4/D7/D29) |
| PATCH semantics | Partial update: omitted fields are unchanged; event types are trimmed and de-duplicated; an empty body is a no-op returning 200 |
| URL rules | Absolute http/https, at most 2,048 characters, no credentials or fragment; plain http only with `ALLOW_INSECURE_HTTP=true` (D29/D30) |
| SSRF on update | The effective URL (new value or stored value) is resolved and validated on every PATCH; blocked targets return `400 ssrf_blocked`, resolution failures return `400 validation_error`, and the stored row is unchanged (D14/D31) |
| Rotation | Returns 200 with the D34 representation plus the new plaintext `signing_secret` exactly once; the previous secret is replaced immediately and `secret_key_version` stays unchanged (D4) |
| Rotation secrecy | GET, list, and PATCH never return the secret or ciphertext; a rotated secret is decryptable with the configured master key for the worker |
| DELETE | Returns `204`; sets `deleted_at` and `is_active = false`; a repeated DELETE, non-owned ID, or unknown ID returns `404`; delivery rows still reference the endpoint (D16) |
| Path validation | A non-UUID `:id` returns `400 validation_error` before any database read (D29) |
| No schema change | The existing endpoint indexes and columns serve the routes; no migration was added |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| List is owner-scoped and hides deleted endpoints | Created two owned endpoints and one for another user, soft-deleted one, then listed | ✅ Only the remaining owned endpoint was returned; the other user's row and the deleted row were absent |
| List ordering and pagination | Three endpoints with distinct `created_at`, requested `?limit=2&offset=1` | ✅ Returned the middle and oldest rows with `pagination {limit: 2, offset: 1, total: 3}` |
| Empty list | Caller with no endpoints | ✅ `{ data: [], pagination: { limit: 20, offset: 0, total: 0 } }` |
| List query validation | `limit=0/101/2.5/abc` and `offset=-1/1.5` | ✅ Every case returned `400 validation_error` |
| Detail representation | Read a created endpoint | ✅ Exactly `id`, `url`, `is_active`, `event_types`, `created_at`, `updated_at`; no secret, ciphertext, key version, owner, or `deleted_at` |
| Detail visibility | Another user's ID, a random UUID, and a soft-deleted endpoint | ✅ All returned the same `404 not_found` |
| PATCH full update | Updated URL, `is_active`, and event types with duplicates and whitespace | ✅ `200` with normalized types; stored row matched; secret ciphertext and key version unchanged |
| PATCH partial update | Sent only `is_active: false` | ✅ URL and event types were preserved |
| PATCH empty body | Sent `{}` | ✅ `200` with the unchanged representation |
| PATCH rejected fields | `user_id`, `id`, secret fields, `secret_key_version`, `deleted_at`, `created_at`, `updated_at` | ✅ Every case returned `400 validation_error`; owner and soft-delete state unchanged |
| PATCH URL rules | Relative, non-http scheme, credentials, fragment, plain http, empty | ✅ Every case returned `400 validation_error`; stored URL unchanged |
| PATCH SSRF re-check | Resolver returned a loopback address while changing the URL | ✅ `400 ssrf_blocked` with `category: loopback`; the IP was not echoed; stored URL unchanged |
| PATCH transport policy | Plain http with `ALLOW_INSECURE_HTTP=true` | ✅ `200` with the http URL stored |
| PATCH visibility | Another user's ID, a soft-deleted endpoint, and a random UUID | ✅ All returned `404 not_found`; the row stayed deleted and inactive |
| Rotation | Rotated a created endpoint | ✅ `200` with the D34 fields plus `signing_secret`; ciphertext changed; master-key version unchanged; the new value decrypted to the returned secret |
| Rotation secrecy | Read the endpoint after rotation | ✅ No secret or ciphertext in the response |
| Repeated rotation | Rotated twice | ✅ Each response contained a different secret |
| Rotation visibility | Another user's ID, a soft-deleted endpoint, and a random UUID | ✅ All returned `404`; the victim's ciphertext was unchanged |
| Soft delete and history | Deleted an endpoint that had a delivery | ✅ `204`; `deleted_at` set, `is_active` false; the delivery row remained |
| Deleted endpoint visibility | Detail and list after delete | ✅ Detail returned `404`; the list total dropped to 0 |
| Repeated and cross-user delete | Deleted twice, then tried another user's and a random UUID | ✅ Repeated, cross-user, and unknown deletes returned `404`; malformed ID returned `400` |
| Cross-user delete safety | Another user called DELETE on an owned endpoint | ✅ `404`; the row stayed active and not deleted |
| Authentication | Called each new route without a key; used the bootstrap key on the list | ✅ `401 unauthorized` and `403 forbidden` |
| Secret-handling regression | `tests/security/secret-handling.test.ts` now exercises the completed GET/list/PATCH surface | ✅ All returned `200`; none contained the plaintext secret |
| Focused endpoint suite | `npx vitest run tests/http/endpoints.test.ts` | ✅ 1 file, 61 tests passed |
| Focused regression suites | `npx vitest run tests/security/secret-handling.test.ts tests/http/auth.test.ts` | ✅ 2 files, 20 tests passed |
| Full suite | `npm test` | ✅ 34 files, 462 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Run the endpoint suite | `npx vitest run tests/http/endpoints.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| List endpoints | `GET /api/v1/endpoints?limit=20&offset=0` with `Authorization: Bearer <user-key>` |
| Read an endpoint | `GET /api/v1/endpoints/<endpoint-id>` with `Authorization: Bearer <user-key>` |
| Update an endpoint | `PATCH /api/v1/endpoints/<endpoint-id>` with `Authorization: Bearer <user-key>` |
| Rotate the secret | `POST /api/v1/endpoints/<endpoint-id>/rotate-secret` with `Authorization: Bearer <user-key>` |
| Delete an endpoint | `DELETE /api/v1/endpoints/<endpoint-id>` with `Authorization: Bearer <user-key>` |

### Notes

| Topic | Note |
|-------|------|
| Scope | This slice completes endpoint management; API-key admin routes (M4.4), the Postman collection (M4.5), and the M4 API test pass (M4.6) remain open. |
| Shared validation | URL and event-type rules moved to `endpoints/validation.ts` so create and update cannot drift; the create behavior and its tests are unchanged. |
| SSRF timing | PATCH re-validates the effective URL on every update, including non-URL fields. This is the strict reading of "validate on create/update"; DNS failure therefore blocks the update with `validation_error`. |
| Empty PATCH | A `{}` body passes strict validation, re-validates the stored URL, and returns the unchanged representation with 200. No rule was added to reject no-op updates. |
| Soft delete | DELETE uses `updateMany` scoped by owner and `deleted_at IS NULL`, so a repeated or cross-user delete cannot rewrite the row and returns 404. |
| Secret rotation | `secret_key_version` tracks the master encryption key (D4a), not the signing secret, so rotation replaces only the ciphertext. The API still decrypts nothing. |
| Secret visibility | Only create and rotate call `toEndpointWithSecretResponse`; list, detail, and PATCH use `toEndpointResponse`, which cannot read secret columns. |
| Rotation window | The previous secret stops working immediately (D4); there is no dual-secret window in v1. |
| Delivery history | Endpoint soft delete leaves deliveries and attempts untouched (D16); the events fan-out query already filters soft-deleted endpoints. |
| Route order | `/endpoints` and `/endpoints/:id` are distinct; `POST /endpoints/:id/rotate-secret` cannot collide with `POST /endpoints`. |
| No migration | The existing `endpoints(user_id, is_active)` and `endpoints(deleted_at)` indexes serve the list and soft-delete filters. |
| Next task | M4.4 — API key management. |

---

## M4.4 — API key management

*Goal:* Add bootstrap-only API-key administration: create a key for an explicit target user and return its plaintext once, list key metadata with D17 pagination, and hard-delete keys so revocation takes effect immediately.

*Done when:* Admin flow works; user keys get `403`.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Create request validation | Strict Zod schema requiring an explicit UUID `user_id` and rejecting client-supplied key material and metadata | `BackEnd/src/api-keys/create-api-key.ts` |
| 2 | API-key query, path, and representation | D17 `limit`/`offset` bounds, UUID path validation, and the five-field D34 representation plus optional one-time plaintext key | `BackEnd/src/api-keys/read-api-key.ts` |
| 3 | API-key handlers | `POST` generates `whk_` keys and stores only hash/prefix/last_four, `GET` lists metadata across users with pagination, and `DELETE` hard-deletes by ID | `BackEnd/src/http/api-keys.ts` |
| 4 | Route wiring | Mounts `POST /api/v1/api-keys`, `GET /api/v1/api-keys`, and `DELETE /api/v1/api-keys/:id` behind the existing bootstrap-only guard | `BackEnd/src/http/router.ts` |
| 5 | API-key management tests | Create response/hash storage, immediate use, strict validation, unknown user, list ordering/pagination, empty envelope, query validation, hard delete and immediate revocation, malformed IDs, and auth boundaries | `BackEnd/tests/http/api-keys.test.ts` |
| 6 | Secret-handling audit update | Confirms plaintext keys appear only in create responses and never in list responses or database rows; hashes are never returned | `BackEnd/tests/security/secret-handling.test.ts` |
| 7 | Auth regression update | Bootstrap pass-through now sees the completed API-key list route instead of the pre-M4.4 404 | `BackEnd/tests/http/auth.test.ts` |
| 8 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### API-key-management contract

| Item | Behavior |
|------|----------|
| Authentication | Bootstrap-only via `X-Bootstrap-Key`; missing or invalid bootstrap key returns `401 unauthorized`; a valid user key on either header returns `403 forbidden` (D6/D18) |
| Create body | `{ "user_id": "<uuid>" }` required; missing, malformed, or non-UUID values return `400 validation_error`; unknown fields such as `key`, `api_key`, `key_hash`, `prefix`, `last_four`, `id`, and `created_at` are rejected (D7/D29/D34) |
| Create target | The target user must already exist; an unknown `user_id` returns `404 not_found` and creates no key (D7/D18) |
| Create success | `201` with `{ id, user_id, prefix, last_four, created_at, api_key }`; the plaintext `whk_` key is returned exactly once (D3/D34) |
| Key storage | Generates `whk_` + 32 random bytes as base64url; stores only SHA-256 `key_hash`, the 8-character `prefix`, and `last_four`; no plaintext key is persisted (D3) |
| Create side effect | A newly created key authenticates user routes immediately using `Authorization: Bearer <key>` |
| List | Across all users, `created_at DESC, id DESC`, D17 `limit` 1–100 (default 20) and `offset >= 0` (default 0), envelope `{ data, pagination: { limit, offset, total } }` (D17/D34) |
| List representation | `id`, `user_id`, `prefix`, `last_four`, `created_at`; never `api_key`, `key_hash`, or ownership metadata not in D34 (D3/D34) |
| List validation | Invalid/out-of-range `limit` or `offset` returns `400 validation_error`; an empty database returns `data: []` with `total: 0` |
| DELETE | Hard-deletes the key row and returns `204`; the user remains; repeated or unknown IDs return `404 not_found`; malformed IDs return `400 validation_error` (D16/D18/D24/D29) |
| Revocation | A deleted key is absent from the database, so the very next request using it returns `401 unauthorized` (D24) |
| Error safety | Responses never include plaintext keys except the create response, never include `key_hash`, and validation errors do not echo submitted key material |
| No schema change | The existing `api_keys` table and `api_keys(user_id)` index serve the routes; no migration was added |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Create returns plaintext once with D34 fields | Created a key for an explicit user and inspected keys/body | ✅ `201` with `id`, `user_id`, `prefix`, `last_four`, `created_at`, `api_key`; `api_key` matched `whk_...` |
| Only approved metadata is stored | Recomputed `hashApiKey` of the returned key and queried the stored row and raw JSON | ✅ Stored hash matched; no plaintext key in row; prefix/last_four matched; lookup by hash found the key |
| New key authenticates immediately | Listed events with the newly created key | ✅ `200` with empty list envelope |
| Create validation | Tested missing/null/non-string/malformed `user_id`, unknown user, and injected key metadata fields | ✅ `400 validation_error` for malformed/missing/extra fields; `404 not_found` for unknown user; no key created |
| Auth boundary | Called POST/GET/DELETE with no key, wrong bootstrap key, user key in `X-Bootstrap-Key`, and user key in `Authorization` | ✅ `401 unauthorized` or `403 forbidden` as documented; no mutation occurred |
| List across users and hides secrets | Provisioned two users, created a third key, listed all keys | ✅ All three returned in `created_at DESC` order with only five D34 fields; plaintext keys and hashes absent |
| List pagination/order | Set distinct `created_at` values, requested `?limit=2&offset=1` | ✅ Returned correct slice with `{ limit: 2, offset: 1, total: 4 }` |
| Empty list envelope | Removed all keys and requested the list | ✅ `{ data: [], pagination: { limit: 20, offset: 0, total: 0 } }` |
| List query validation | Tested `limit=0/101/2.5/abc` and `offset=-1/1.5` | ✅ Every case returned `400 validation_error` |
| Delete and immediate revocation | Used a key successfully, deleted it through the admin route, then reused it; also listed and checked the user row | ✅ `204`; row removed; next request `401 unauthorized`; user and original key retained; deleted key absent from list |
| Delete error cases | Repeated delete, random UUID delete, and malformed ID delete | ✅ Repeated/unknown `404 not_found`; malformed `400 validation_error` |
| Rotation flow (D24) | Created a replacement key, confirmed both keys worked, deleted the old key, then reused both | ✅ Old key returned `401 unauthorized`; replacement stayed `200` |
| Secret-handling regression | Extended audit to create/list API keys and dump database rows | ✅ Plaintext only in create response; hash never returned; plaintext absent from dump |
| Focused suites | `npx vitest run tests/http/api-keys.test.ts tests/http/auth.test.ts tests/security/secret-handling.test.ts` | ✅ 3 files, 38 tests passed |
| Full suite | `npm test` | ✅ 35 files, 480 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Run the API-key and regression suites | `npx vitest run tests/http/api-keys.test.ts tests/http/auth.test.ts tests/security/secret-handling.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Create a key | `POST /api/v1/api-keys` with `X-Bootstrap-Key: <bootstrap-key>` and `{ "user_id": "<user-id>" }` |
| List keys | `GET /api/v1/api-keys?limit=20&offset=0` with `X-Bootstrap-Key: <bootstrap-key>` |
| Delete a key | `DELETE /api/v1/api-keys/<api-key-id>` with `X-Bootstrap-Key: <bootstrap-key>` |

### Notes

| Topic | Note |
|-------|------|
| Completion state | The previous commit added the M4.4 validators and handlers without routes, tests, or docs; this slice wired the routes, added tests, and verified the full suite. |
| Admin boundary | The bootstrap middleware on `/api-keys` derives admin authority; valid user keys on either header receive `403`, while missing or wrong credentials receive `401` (D6/D18). |
| Plaintext field name | The create response uses `api_key` for the one-time plaintext value; this is the implementation name paired with the D34 metadata fields, mirroring `signing_secret` on endpoint create/rotate. |
| Key rotation | D24 has no dedicated rotation route: create a new key with `POST /api/v1/api-keys` and delete the old key with `DELETE /api/v1/api-keys/:id`. |
| Delete scope | Because `/api-keys` is admin-only, DELETE can remove any user's key by ID; it never deletes the user. |
| Target user | Creation does not auto-provision users; an unknown `user_id` returns `404`, so users are still provisioned by the existing CLI or seeded out of band. |
| Pagination convention | API-key list reuses the D17 coercion and bounds behavior of the other list endpoints; invalid query values map to the standard D18 `validation_error`. |
| Scope | This slice completes API-key management; the Postman collection (M4.5) and M4 API test pass (M4.6) remain open. |
| Next task | M4.5 — Postman collection. |

---

## M4.5 — Postman collection

*Goal:* Provide an importable Postman collection and environment that exercise the complete documented v1 API surface, both auth modes, environment variables, and negative cases end-to-end.

*Done when:* Collection runs end-to-end.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Postman collection | Collection v2.1 with 6 folders and 81 requests covering all 16 documented routes, both auth modes, happy paths, and negative cases | `Postman/webhook-delivery-system.postman_collection.json` |
| 2 | Local environment template | Environment variables for `baseUrl`, `bootstrapKey`, `userId`, `endpointUrl`, `deliveryWaitMs`, and runtime-captured IDs/secrets (placeholders only) | `Postman/local.postman_environment.json` |
| 3 | Collection-level scripts | Pre-request guard for required environment variables; test guard for the D18 error envelope and stack-trace safety on every error response | `Postman/webhook-delivery-system.postman_collection.json` |
| 4 | API-key folder | Bootstrap auth: create/list/delete, one-time plaintext, metadata-only list, revocation, malformed/unknown IDs, strict body validation | `Postman/webhook-delivery-system.postman_collection.json` |
| 5 | Endpoint folder | User auth: create/list/detail/update/rotate-secret/soft-delete, D34 shapes, secret omission, SSRF block, transport policy, strict bodies, path/query errors | `Postman/webhook-delivery-system.postman_collection.json` |
| 6 | Event and delivery folders | Ingestion, zero-fan-out array payload, event reads, delivery/attempts reads, status filter, pagination, worker terminal failure, manual retry, validation/media-type/size/path/query errors | `Postman/webhook-delivery-system.postman_collection.json` |
| 7 | Auth-boundary and cleanup folders | User/admin token confusion (`401` vs `403`) and end-of-run endpoint/API-key cleanup with revocation checks | `Postman/webhook-delivery-system.postman_collection.json` |
| 8 | Collection guide | Import steps, prerequisites, environment variables, Postman/Newman commands, config assumptions, and coverage summary | `Postman/README.md` |
| 9 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Postman-collection contract

| Item | Behavior |
|------|----------|
| Schema | Postman Collection v2.1 and Postman environment format |
| Routes | Covers all 16 documented routes: 6 endpoint routes, 3 event routes, 4 delivery/attempt/retry routes, and 3 API-key routes |
| Auth modes | User routes use `Authorization: Bearer {{userApiKey}}`; admin routes use `X-Bootstrap-Key: {{bootstrapKey}}`; boundary folder checks `401` and `403` |
| Required environment | `baseUrl`, `bootstrapKey`, `userId`, `endpointUrl`; optional `deliveryWaitMs` (default 5000) |
| Runtime variables | Captures created key/endpoint/event/delivery IDs and one-time secrets from responses into the environment; no credentials are committed |
| User setup | A seed user is provisioned with `npm run provision` and its `user_id` is set as `userId`; the collection creates its own user API keys through the admin route |
| Endpoint target | `endpointUrl` defaults to public `https://example.com/webhook`; it must pass SSRF validation and return a terminal non-2xx (example.com returns `404`) so the delivery reaches `failed` for the manual-retry positive path |
| Config assumption | `ALLOW_INSECURE_HTTP=false` (default), so the plain-`http` negative case expects `400 validation_error`; `https://localhost/webhook` deterministically returns `400 ssrf_blocked` |
| Ordering | Folders run in collection order: admin key setup, endpoint lifecycle, event lifecycle, delivery/retry, auth boundaries, cleanup |
| Sessions and timing | Worker must be running (`PROCESS_ROLE=all`); the delivery detail request waits `deliveryWaitMs` before asserting the worker-produced terminal failure |
| Error assertions | Request-level assertions check status and canonical code; collection-level test checks the D18 envelope shape and absence of stack traces on every `4xx`/`5xx` |
| Cleanup | Final folder soft-deletes the primary endpoint and hard-deletes the primary API key, then confirms `404` and `401`; events and delivery history remain per v1 retention rules |
| No app change | No production code, schema, migration, or npm script changed; the collection runs against the existing API/worker stack |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Collection imports and parses | Validated both JSON files and ran them with Newman 6.2.3 against the local API + worker stack | ✅ Parsed and executed |
| Every documented route covered | Counted route requests in the 81-request collection against the 16 documented routes | ✅ All 16 routes exercised with success and negative requests |
| Both auth modes covered | User requests use Bearer keys; admin requests use `X-Bootstrap-Key`; auth-boundary folder tests missing/invalid key and wrong credential type | ✅ `401` and `403` assertions passed |
| Environment variables work | Imported the local environment template, supplied `bootstrapKey`, `userId`, `baseUrl`, and `endpointUrl`, and captured runtime IDs/secrets via `pm.environment.set` | ✅ Full run resolved all variables |
| API-key flow | Created primary and disposable keys, listed metadata, deleted disposable key, reused it, and repeated delete | ✅ `201`, `200`, `204`, `401`, `404` as expected |
| Endpoint flow | Created, listed, read, patched, rotated secret, read again, created/deleted disposable endpoint, and ran SSRF/http/strict/ID negatives | ✅ All assertions passed; secrets omitted from reads |
| Event flow | Ingested matching object event and zero-match array event, read list/detail, exercised `400`/`415`/`413` and path/query errors | ✅ All assertions passed |
| Delivery and retry flow | Worker delivered to example.com and returned terminal `404`; collection waited, verified failed delivery and attempt, filtered/paginated, and manually retried | ✅ Failed delivery had one terminal attempt; retry returned a new `delivery_id` |
| Cleanup and revocation | Collection deleted primary endpoint and API key and retried access | ✅ Endpoint `404`; deleted key `401` |
| Full Newman run | `npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json -e <filled-env>` | ✅ 81 requests, 135 assertions, 0 failures |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Existing test suite | Not modified by this slice; last verified at M4.4 | ✅ 35 files, 480 tests passed |

### Commands

| Step | Command |
|------|---------|
| Start dependencies | `docker compose -f Infra/docker-compose.yml up -d --wait` |
| Seed a Postman user | `cd BackEnd; npm run provision -- --email postman@example.com --name "Postman"` |
| Start API and worker | `cd BackEnd; npm run build; npm start` (or `npm run dev`) |
| Run in Postman | Import `Postman/webhook-delivery-system.postman_collection.json` and `Postman/local.postman_environment.json`, fill `bootstrapKey` and `userId`, then run the collection |
| Run with Newman | `npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json -e <filled-environment.json>` |

### Notes

| Topic | Note |
|-------|------|
| No committed secrets | The committed environment template leaves `bootstrapKey` and `userId` empty and marks runtime secrets as secret type; filled environments are local only. |
| Seed user | The API has no user-creation route; `userId` must come from `npm run provision` or an existing database row. |
| Worker dependency | The collection intentionally exercises asynchronous delivery, attempts, terminal failure, and manual retry, so it expects the API and worker roles to be running. |
| External target | `endpointUrl` defaults to `https://example.com/webhook`, which resolves publicly and returns a terminal 404. A custom URL must pass SSRF validation and fail terminally for the retry expectation to hold. |
| Wait strategy | Postman/Newman pre-request `setTimeout` waits `deliveryWaitMs` (default 5 seconds) before asserting the worker result; this kept the collection dependency-free while proving the worker path. |
| Negative-code coverage | Covers `400`, `401`, `403`, `404`, `413`, and `415`; `409` retry conflict remains covered by API tests because its timing depends on delivery state. |
| Cleanup scope | Runs leave event and delivery history rows (no v1 delete route) but remove the created endpoints (soft delete) and API keys (hard delete). |
| Newman usage | Newman is invoked with `npx` for verification only; no package.json script or dependency was added. |
| Next task | M4.6 — API tests. |

---

## M4.6 — API tests

*Goal:* Prove the cross-cutting API contract that must hold on every documented route: auth (`401`/`403`), ownership (`404`), validation (`400`), and D17 pagination.

*Done when:* Tests pass.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Authentication boundary matrix | All 13 user routes and 3 admin routes exercised without credentials, with unknown/invalid keys, with the wrong credential type in both headers (`401` vs `403`), and with the valid credential to prove pass-through | `BackEnd/tests/http/api-contract.test.ts` |
| 2 | Ownership matrix | Every single-resource user route returns the documented `404 not_found` for another user's resource, and foreign vs unknown IDs return identical response bodies | `BackEnd/tests/http/api-contract.test.ts` |
| 3 | Ownership list scoping | Endpoint, event, and delivery lists return empty D34 envelopes for a viewer and hide cross-owner deliveries (event owned, endpoint foreign) | `BackEnd/tests/http/api-contract.test.ts` |
| 4 | Path ID validation matrix | Malformed path IDs on all 8 user single-resource routes and the admin delete route return `400 validation_error` with an `id` issue | `BackEnd/tests/http/api-contract.test.ts` |
| 5 | Strict body validation matrix | Unknown/server-managed fields rejected on endpoint create/PATCH, event create, and API-key create; non-object JSON bodies rejected on all three creates; unknown delivery `status` filter rejected | `BackEnd/tests/http/api-contract.test.ts` |
| 6 | Pagination validation matrix | Invalid `limit`/`offset` values (`0`, `101`, `1.5`, `abc`, `-1`) return `400 validation_error` with the right issue path on every list route; boundary windows `limit=1` and `limit=100` accepted | `BackEnd/tests/http/api-contract.test.ts` |
| 7 | Pagination behavior | Events, endpoints, deliveries, attempts, and admin API keys page with `limit`/`offset`, newest-first ordering, unpaginated `total`, default envelope, soft-delete/cross-owner exclusion, and status filter totals | `BackEnd/tests/http/api-contract.test.ts` |
| 8 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### API-test contract

| Item | Behavior |
|------|----------|
| Suite size | 24 tests in one cross-cutting file; complements existing per-resource tests rather than duplicating their detailed assertions |
| Auth boundary | Missing or invalid credentials → `401 unauthorized`; valid credential type on the wrong route (bootstrap on user routes, user key on admin routes via either header) → `403 forbidden` |
| Ownership | Foreign and unknown IDs both return `404 not_found` with identical bodies; list endpoints exclude foreign rows |
| Error envelope | Every asserted error uses the D18 shape with the canonical code and no stack trace |
| Validation | Strict Zod bodies, UUID path params, D17 query bounds, and the delivery `status` enum |
| Pagination | `limit` default 20 / max 100, `offset` default 0, `created_at DESC, id DESC`, `total` reflects the filter before paging |
| No app change | No production code, schema, migration, or dependency changed; the suite runs against the existing API handlers |
| Demo | Complete Postman collection executed with Newman 6.2.3 against the local API + worker stack with a freshly provisioned user |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Auth `401`/`403` covered | Ran the route matrices across all 13 user routes and 3 admin routes | ✅ All assertions passed |
| Ownership `404` covered | Foreign vs unknown IDs across 8 single-resource routes plus list scoping and mixed-owner delivery | ✅ Identical `404` bodies; foreign rows hidden |
| Validation covered | Strict-body, malformed-ID, invalid-pagination, and invalid-status matrices | ✅ `400 validation_error` with expected issue paths |
| Pagination covered | Boundary windows, invalid windows, default envelopes, ordering, totals, filter, and attempts pages | ✅ All assertions passed |
| New suite | `npx vitest run tests/http/api-contract.test.ts` | ✅ 1 file, 24 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 36 files, 504 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Demo stack | Docker Compose PostgreSQL 16 + Redis 7; `npm run migrate`; `npm run build`; `npm start` (`PROCESS_ROLE=all`: API + worker) | ✅ Listening on port 3000; worker concurrency 5 |
| Demo user | `npm run provision -- --email postman@example.com --name "Postman"` | ✅ Provisioned (`user_id` captured) |
| Demo run | `npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json -e <filled-env>` | ✅ 81 requests, 135 assertions, 0 failures; 15.6s |

### Commands

| Step | Command |
|------|---------|
| New M4.6 suite | `cd BackEnd; npx vitest run tests/http/api-contract.test.ts` |
| Full test suite | `cd BackEnd; npm test` |
| Build | `cd BackEnd; npm run build` |
| Start dependencies | `docker compose -f Infra/docker-compose.yml up -d --wait` |
| Provision demo user | `cd BackEnd; npm run provision -- --email postman@example.com --name "Postman"` |
| Start API and worker | `cd BackEnd; npm start` (default `PROCESS_ROLE=all`) |
| Run demo | `npx --yes newman@6.2.3 run Postman/webhook-delivery-system.postman_collection.json -e <filled-environment.json>` |

### Notes

| Topic | Note |
|-------|------|
| Zod unknown-key shape | `.strict()` rejections surface as an `unrecognized_keys` issue with an empty issue path and the field name in the message; the suite asserts that shape rather than a field path |
| No-content-type ingestion | `POST /api/v1/events` without `Content-Type: application/json` returns `415 unsupported_media_type` before body validation, so credential pass-through is asserted with `415` |
| Duplicate wait timings | Delivery waiting and retry `409` conflict timing remain covered by the dedicated delivery/worker tests; this suite stays deterministic and fast |
| Filled environment | The demo environment file was created outside the repository under the temp directory; no bootstrap key, user API key, or plaintext secret was committed |
| Next task | M5.1 — Structured logging. |

---

## M5.1 — Structured logging

*Goal:* Pino JSON logs with request/job IDs and event, delivery, and attempt IDs; redact Authorization, X-Bootstrap-Key, API keys, signing secrets, and payload bodies so one delivery can be traced through API, queue, and worker without leaking credentials.

*Done when:* A single delivery can be traced through API, queue, and worker with redacted structured JSON logs.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Structured logger module | Pino 10.4.0 JSON logger, `silent` default in tests and `info` otherwise, stdout output, shared default logger, plus sync stderr destination for CLI errors; recursive plain-field/string redaction and custom `err`/`req`/`res` serializers behind Pino `redact` paths | `BackEnd/src/logging/logger.ts` |
| 2 | Request logging | `pino-http` 11.0.0 middleware mounted before body parsing: UUID request IDs returned as `X-Request-Id`, sanitized request metadata and status-only responses, no request/response bodies, request context for event/delivery IDs, and level mapping (`info`/`warn`/`error`) | `BackEnd/src/logging/http.ts`, `BackEnd/src/http/app.ts` |
| 3 | API trace logs and error logs | Event ingestion, per-delivery enqueue success/failure, and manual-retry enqueue logs carry `request_id`, `event_id`, `delivery_id`, and `job_id`; 500-class failures log through the request logger with a redacted error while responses stay D18-safe | `BackEnd/src/http/events.ts`, `BackEnd/src/http/deliveries.ts`, `BackEnd/src/http/errors.ts` |
| 4 | Worker attempt logs | Job logger carries `job_id` (BullMQ job ID = delivery ID) and `delivery_id`; claims add `event_id`; the result transaction returns the created `attempt_id`, and result logs add attempt number, status, classification, status code, error code, retry delay, and next attempt time; worker `error`/`failed` listeners emit structured JSON | `BackEnd/src/worker/delivery-processor.ts`, `BackEnd/src/worker/delivery-worker.ts` |
| 5 | Sweeper, queue, and Redis logs | Each sweep pass gets a `sweep_id`; recovery logs include delivery/job IDs, delay, and pass counts; failed sweeps log `sweep_id` and the redacted error; BullMQ queue and ioredis error listeners emit structured JSON | `BackEnd/src/worker/delivery-sweeper.ts`, `BackEnd/src/queue/delivery-queue.ts`, `BackEnd/src/redis/client.ts` |
| 6 | Runtime and CLI wiring | Process logger flows through `startServer` and `startRuntime` to HTTP, queue, Redis, worker, and sweeper; startup/config errors are Pino JSON; provision, demo, and verifier CLI errors use Pino stderr while human results and the one-time provisioning key stay operator stdout output | `BackEnd/src/main.ts`, `BackEnd/src/runtime.ts`, `BackEnd/src/server.ts`, `BackEnd/src/cli/provision.ts`, `BackEnd/src/cli/demo.ts`, `BackEnd/src/cli/verify-webhook.ts` |
| 7 | Logging tests and redaction audit | Pino JSON shape and field/error/message redaction tests; HTTP request-ID and 500 redaction tests; an end-to-end API → queue → worker traceability test asserting event/delivery/attempt IDs and no secrets/payloads in any line; secret-handling audit updated to capture Pino output and check `sweep_id` | `BackEnd/tests/logging/logger.test.ts`, `BackEnd/tests/logging/traceability.test.ts`, `BackEnd/tests/security/secret-handling.test.ts`, `BackEnd/tests/support/log-capture.ts` |
| 8 | Existing CLI test update | Verifier CLI tests inject a capturing Pino logger for the structured stderr error path | `BackEnd/tests/cli/verify-webhook.test.ts` |
| 9 | Pinned dependencies | Exact `pino` 10.4.0 and `pino-http` 11.0.0 with lockfile entries | `BackEnd/package.json`, `BackEnd/package-lock.json` |
| 10 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Structured-logging contract

| Item | Behavior |
|------|----------|
| Output format | One Pino JSON object per line with standard `level`, `time`, `pid`, `hostname`, and `msg` fields; production writes to stdout, CLI errors to stderr |
| Request IDs | Every HTTP request gets a server-generated UUID `request_id`, also returned in the `X-Request-Id` response header |
| Request completion | One completion line per request with `request_id`, `req` (`id`, method, URL path, sanitized headers, remote address), `res` (status code only), and any handler-attached `event_id`/`delivery_id`/`delivery_count` |
| Request privacy | No request or response bodies are logged; `Authorization`, `Proxy-Authorization`, `X-Bootstrap-Key`, and cookie headers serialize as `[REDACTED]` |
| Field redaction | Sensitive field names are normalized (case/separators ignored), so `api_key`, `apiKey`, `signing_secret`, `signingSecret`, `signingSecretCiphertext`, `payload`, `raw_payload`, `rawPayload`, `response_body`, `body`, `secret`, and `token` fields become `[REDACTED]` recursively |
| String/error redaction | `whk_` API keys, `whsec_` signing secrets, and `Authorization`/`X-Bootstrap-Key` assignments inside messages, nested strings, printf arguments, and Error messages/stacks are replaced with `[REDACTED]`; error type/message/stack remain available |
| Event ingestion trace | `Event ingested` (info, `request_id`, `event_id`, `delivery_count`), `Delivery enqueued` per delivery (info, `request_id`, `event_id`, `delivery_id`, `job_id`), and enqueue failure (warn, same IDs plus sanitized `err`) |
| Manual-retry trace | `Manual retry delivery enqueued` / `Manual retry enqueue failed` include `request_id`, original `event_id`, new `delivery_id`/`job_id`, and `source_delivery_id` |
| Worker trace | `Delivery claimed` has `job_id`, `delivery_id`, `event_id`; `Delivery succeeded` / `Delivery retry scheduled` / `Delivery failed` add `attempt_id`, `attempt_number`, `delivery_status`, `classification`, `status_code`, `error_code`, `retry_delay_ms`, and `next_attempt_at` |
| Sweeper trace | `Stale delivery re-enqueued` has `sweep_id`, `delivery_id`, `job_id`, and `delay_ms`; sweep summaries include `sweep_id`, `scanned`, and `enqueued`; failures include `sweep_id` and sanitized `err` |
| Queue/Redis errors | Queue `error` and Redis client `error` listeners write structured `error` records with component and redacted error instead of swallowing or using `console` |
| API 500 logging | Unhandled 500-class errors log `Unhandled request error` with a redacted `err`; responses remain the D18 `internal_error` body without stack traces |
| CLI behavior | Provision/demo/verifier error output is Pino JSON on stderr; usage text and demo/verifier human results remain human-facing; the provisioned API key is printed once to stdout and never logged |
| Payload debugging | Payload/response bodies are never logged by default; no approved opt-in flag was added in this slice (D19) |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Pinned dependencies | `npm install --save-exact pino@10.4.0 pino-http@11.0.0` and `npm ls pino pino-http --depth=0` | ✅ `pino@10.4.0`, `pino-http@11.0.0`, lockfile updated |
| JSON logger and redaction | `npx vitest run tests/logging/logger.test.ts` (JSON shape, sensitive fields/headers, credential strings in messages/printf/errors, request IDs, 500 logs) | ✅ 6 tests passed |
| End-to-end traceability | `npx vitest run tests/logging/traceability.test.ts` (real API + queue + worker delivery; checks request/event/delivery/job/attempt IDs and absence of API key, bootstrap key, signing secret, payload, and response markers) | ✅ 2 tests passed |
| Enqueue failure audit | Same traceability suite forces enqueue failure and verifies 202 response, warning with event/delivery/job IDs, redacted error, and no secret leakage | ✅ Passed |
| Secret-handling regression | `npx vitest run tests/security/secret-handling.test.ts` (updated create-log and sweeper-failure assertions to inject Pino capture; verifies `sweep_id` and `[REDACTED]`) | ✅ 11 tests passed |
| Verifier CLI regression | `npx vitest run tests/cli/verify-webhook.test.ts` (captures structured Pino stderr while preserving exit codes and human/JSON stdout) | ✅ 7 tests passed |
| Focused M5.1 + audit suites | `npx vitest run tests/logging/logger.test.ts tests/logging/traceability.test.ts tests/security/secret-handling.test.ts` | ✅ 3 files, 19 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 38 files, 512 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| Queue/Redis/worker/sweeper logs | Code paths reviewed and covered by existing worker/sweeper/queue integration suites plus logger redaction tests; no runtime `console` error output remains in `src` (only human CLI stdout output remains) | ✅ Full suite passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d` |
| Run the logging suites | `npx vitest run tests/logging/logger.test.ts tests/logging/traceability.test.ts` |
| Run the secret-handling audit | `npx vitest run tests/security/secret-handling.test.ts` |
| Run verifier CLI tests | `npx vitest run tests/cli/verify-webhook.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Inspect installed log versions | `npm ls pino pino-http --depth=0` |

### Notes

| Topic | Note |
|-------|------|
| Exact pins | D35 requires exact Pino versions; `package.json` pins `pino` 10.4.0 and `pino-http` 11.0.0 with lockfile entries committed |
| Default test level | `createLogger()` defaults to `silent` when `NODE_ENV=test` so existing tests do not emit logs; tests inject an in-memory destination (`createLogCapture`) and assert exact JSON lines |
| Redaction layering | `redactSecrets` handles credential-shaped strings, the recursive sanitizer handles sensitive field names and nested structures, Pino `redact` paths cover raw header/field keys, and custom `req`/`err` serializers strip headers/bodies and preserve sanitized Error metadata |
| Request serializer | `req` logs method, URL path, sanitized headers, remote address, and request ID, never the parsed body; `res` logs status code only |
| Attempt ID visibility | The worker transaction now selects the inserted attempt ID and returns it with the recorded result so result/retry/failure lines can carry `attempt_id`; attempt numbering and commit semantics are unchanged |
| Trace join keys | API lines and queue/worker lines join on `request_id` (API) and on `delivery_id` = `job_id` (BullMQ deterministic job ID); worker lines add `event_id` and `attempt_id` |
| Payload debugging | No opt-in payload logging flag was added; D19 requires approved opt-in, which is not part of this slice |
| CLI output separation | Provision/demo/verifier human output stays on stdout; CLI errors are structured Pino JSON on stderr, with usage text written separately; the one-time plaintext API key remains operator stdout output and is never passed to the logger |
| Historical TODO notes | Earlier milestone notes that mention M5.1 deferrals remain as historical records; the entries above record what this slice closed |
| No schema change | No Prisma schema, migration, or database behavior changed; only logging/observability code and dependencies were added |
| Next task | M5.2 — Error contract. |

---

## M5.2 — Error contract

*Goal:* apply the D18 `{ error: { code, message, details? } }` shape and canonical status codes on every failure path, including body parsing and route matching, and never leak stack traces or internal details in production.

*Done when:* Error responses match `decisions.md`.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Canonical error catalog | `ERROR_STATUS_BY_CODE` pins every D18 code to its documented status; `ErrorCode` makes non-canonical codes a compile error; `AppError` rejects a status/code mismatch at construction; shared `errorResponseBody` helper emits only `{ code, message, details? }` | `BackEnd/src/http/errors.ts` |
| 2 | Shared JSON media-type guard | `requireJsonContentType` returns `415 unsupported_media_type` unless the request is `application/json`; mounted after authentication on every JSON-body route (`POST /events`, `POST /endpoints`, `PATCH /endpoints/:id`, `POST /api-keys`) so auth still wins and validate-before-work ordering is preserved | `BackEnd/src/http/content-type.ts`, `BackEnd/src/http/router.ts`, `BackEnd/src/http/events.ts` |
| 3 | Parser and URL fault mapping | Body-parser errors map to canonical `413 payload_too_large`, `415 unsupported_media_type`, and `400 validation_error`; Express malformed percent-encoding `URIError` maps to `400 validation_error` ("Request path is not valid") instead of `500` | `BackEnd/src/http/errors.ts` |
| 4 | Production leak guard | Unknown errors always return `500 internal_error` with the generic message, no stack/message/name; `AppError` 5xx and unknown failures log redacted errors structured; `headersSent` failures log and destroy the response instead of delegating to Express's default handler; `fallbackErrorHandler` preserves the D18 `500` shape if the main handler itself throws | `BackEnd/src/http/errors.ts`, `BackEnd/src/http/app.ts` |
| 5 | Error contract test suite | Canonical status/code matrix, catalog and `AppError` invariant, media-type guard on all body routes with auth precedence, charset/JSON parse failures, malformed path encoding, unknown route/method, production/development internal-error leak checks, log redaction, and fallback-handler behavior | `BackEnd/tests/http/error-contract.test.ts` |
| 6 | Existing contract alignment | Updated the M4.6 auth pass-through matrix where body routes with no `Content-Type` now return `415` (previously `400` on endpoint/API-key create and PATCH) | `BackEnd/tests/http/api-contract.test.ts` |
| 7 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Error-contract details

| Item | Behavior |
|------|----------|
| Response shape | Always `{ "error": { "code": <canonical code>, "message": <non-empty string>, "details"?: <plain object> } }`; no top-level fields other than `error` and no `stack` property |
| Success unchanged | 2xx response bodies, statuses, representations, and pagination remain as documented in D34 |
| Canonical status pairs | `validation_error` 400, `ssrf_blocked` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `payload_too_large` 413, `unsupported_media_type` 415, `internal_error` 500 |
| `AppError` invariant | Constructing `AppError` with a status that differs from the canonical code's status throws an internal mapping error before any response is shaped |
| Media types | Any JSON-body route returns `415 unsupported_media_type` for non-JSON media types or a missing `Content-Type`; check runs after credentials so missing/bad credentials still return `401`/`403` |
| Parser mapping | Malformed JSON → `400 validation_error` ("Request body is not valid JSON"); body over 1 MiB → `413 payload_too_large`; unsupported charset/encoding → `415 unsupported_media_type` |
| Zod mapping | `400 validation_error` ("Request validation failed") with `details.issues` containing `path`, `message`, and `code` |
| Malformed URL encoding | Path parameter decode failure → `400 validation_error` ("Request path is not valid"), never an internal `500` |
| SSRF mapping | Blocked URL at create/update → `400 ssrf_blocked` ("Endpoint URL is not allowed") with `details.category`, no resolved IP leaked |
| Internal errors | Every other thrown value (including non-Error values) → `500 internal_error` ("Internal server error"); internal message, error name, stack, and secret values never appear in the response |
| Production safety | Behavior is identical in production/development/test environments; no Express default error handler is allowed to render stacks, and the terminal fallback handler still emits the D18 `500` shape |
| Logging | 5xx failures are logged through Pino with the redacted error; 4xx responses are covered by request completion logs; payloads and credentials never enter error responses |
| Error details | `details` appears only when supplied; validation/SSRF errors use a plain object; 401/403/404/409/413/415/500 responses omit it unless a handler supplies one |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Canonical catalog and invariant | Focused suite asserts the exact D18 code/status map and rejects mismatched `AppError` construction | ✅ Passed |
| Full status/code shape matrix | Exercised 400 validation, 400 ssrf_blocked, 401, 403, 404, 409, 413, 415, and 500 and asserted JSON content type, `X-Request-Id`, exact envelope keys, and no stack trace | ✅ All passed |
| Media-type guard | Tested `text/plain`, form-urlencoded, and missing `Content-Type` across all four JSON-body routes; verified no rows changed and auth still wins | ✅ All returned `415`; unauthenticated request stayed `401` |
| Parser faults | Unsupported charset returned `415`; malformed JSON returned `400 validation_error`; oversized body returned `413 payload_too_large` | ✅ Passed |
| Malformed path encoding | Requested `/decode/%E0%A4%A` through a route parameter | ✅ `400 validation_error` "Request path is not valid" |
| Unknown route/method | Requested unknown path and unsupported method | ✅ Both `404 not_found` in D18 shape |
| Stack-trace safety | Threw sentinel Error and non-Error string under `NODE_ENV=production`, `development`, and `test`; checked response bodies and logs; simulated main-handler failure via hostile proxy object to hit fallback handler | ✅ Generic `500` only; sentinel present only in logs; fallback emitted D18 shape |
| Log redaction on 500 | Threw an error containing a user API key and signing secret; captured Pino output | ✅ Response generic; log contained `[REDACTED]` and neither credential |
| New suite | `npx vitest run tests/http/error-contract.test.ts` | ✅ 1 file, 11 tests passed |
| API contract regression | `npx vitest run tests/http/app.test.ts tests/http/events.test.ts tests/http/endpoints.test.ts tests/http/api-keys.test.ts tests/http/api-contract.test.ts` | ✅ 5 files, 140 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 39 files, 523 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Run the error-contract suite | `npx vitest run tests/http/error-contract.test.ts` |
| Run HTTP regression suites | `npx vitest run tests/http/app.test.ts tests/http/events.test.ts tests/http/endpoints.test.ts tests/http/api-keys.test.ts tests/http/api-contract.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |

### Notes

| Topic | Note |
|------|------|
| No schema or dependency change | Only HTTP error/validation code and tests changed; Prisma schema, migrations, package.json, and lockfile are untouched |
| Shared guard ordering | `requireJsonContentType` is route-level and mounted after the router's auth middleware, so missing/bad credentials still produce `401`/`403` before any media-type or body validation |
| M4.6 contract update | The auth pass-through matrix now expects `415` for body routes sent without `Content-Type` (`POST /endpoints`, `PATCH /endpoints/:id`, `POST /api-keys`), matching ingestion's existing `415` behavior under D29 |
| Header-sent failures | When headers are already sent, a JSON error body cannot replace the response; the handler logs the redacted error and destroys the connection rather than invoking Express's default final handler |
| Fallback handler | Mounted after the main error handler as a final guard; it logs and returns the canonical `500` shape if response shaping itself fails |
| Malformed `details` | Body-parser and auth/404/conflict/size/media-type errors keep `details` omitted (D18 marks it optional); validation and SSRF errors carry a plain `details` object |
| Raw payload mapping | `raw_payload` extraction failures continue to surface as `400 validation_error` ("Request body could not be read") through the existing handler; no response text or payload is echoed |
| Next task | M5.3 — Graceful shutdown. |

---

## M5.3 — Graceful shutdown

*Goal:* On `SIGTERM`, stop HTTP and the worker, close BullMQ/Redis/Prisma, and avoid losing in-flight jobs.

*Done when:* Restart during work loses no delivery.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Signal handlers | `installShutdownHandlers` listens for `SIGTERM` and `SIGINT`, starts shutdown once, ignores repeated signals while draining, logs received/ignored/completed/failed with signal, role, and duration, sets process exit code `0`/`1`, and removes listeners on uninstall; signal target is injectable for tests | `BackEnd/src/shutdown.ts`, `BackEnd/src/main.ts` |
| 2 | HTTP drain phase | `RunningServer.stopHttp()` immediately stops accepting connections via `server.close()`, closes idle keep-alive sockets, and resolves only after in-flight HTTP requests finish without closing shared resources; adds a `routes` test seam to `startServer` | `BackEnd/src/server.ts` |
| 3 | Idempotent resource close | `RunningServer.close()` shares one close promise and runs HTTP drain, BullMQ queue close, ioredis quit/disconnect, and Prisma disconnect through failure-tolerant cleanup helpers; worker `close()` shares one non-forced BullMQ close promise | `BackEnd/src/server.ts`, `BackEnd/src/worker/delivery-worker.ts`, `BackEnd/src/lifecycle.ts` |
| 4 | Runtime drain ordering | API+worker mode stops HTTP acceptance, worker fetching, and the sweeper concurrently, waits for in-flight requests and active jobs to finish, then closes BullMQ/Redis/Prisma; worker-only mode drains sweeper and active jobs before closing resources; repeated/concurrent `close()` calls reuse the same promise, and startup failures still clean up every resource | `BackEnd/src/runtime.ts` |
| 5 | Shutdown tests | Signal handling (`SIGTERM`, `SIGINT`, repeat signal, uninstall, redacted failure/exit code), HTTP in-flight drain and rejection of new connections, active delivery drain plus queued-job recovery after restart, and end-to-end `SIGTERM` during an API-triggered in-flight delivery | `BackEnd/tests/server/graceful-shutdown.test.ts` |
| 6 | Milestone record | Deliverables, shutdown contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Shutdown contract

| Item | Behavior |
|------|----------|
| Triggers | `SIGTERM` and `SIGINT` are installed by `main.ts` after the runtime starts and before readiness logs are written |
| First signal | Logs `Shutdown signal received` (`component: "shutdown"`, `signal`, `process_role`) and starts the runtime drain |
| Repeated signal | Logs `Shutdown already in progress; signal ignored` and reuses the same shutdown promise; active requests/jobs are never interrupted |
| HTTP stop | New connections are refused immediately; idle keep-alive sockets are closed; in-flight HTTP requests run to completion before shutdown continues |
| Worker stop | Non-forced BullMQ `worker.close()` stops fetching new jobs and waits for active jobs to finish, including their result transaction and delayed-job move |
| Queued jobs | Waiting/delayed BullMQ jobs stay in Redis across shutdown and are consumed after restart by the next worker |
| Sweeper stop | Timer is cleared and any in-flight sweep pass is awaited before its database/queue dependencies close |
| API+worker (`all`) order | Stop HTTP, worker, and sweeper concurrently -> await all three drains -> close BullMQ queue -> close ioredis -> disconnect Prisma |
| Worker-only order | Stop sweeper and worker concurrently -> await active job -> close BullMQ queue -> disconnect Prisma |
| API-only order | Stop HTTP and await in-flight requests -> close BullMQ queue -> close ioredis -> disconnect Prisma |
| Failure handling | Every cleanup step is attempted even if an earlier step fails; the first failure is rethrown. The signal path logs `Graceful shutdown failed` with a redacted `err` and sets exit code `1`; success sets exit code `0` and logs `Graceful shutdown completed` with `duration_ms` |
| Idempotency | `stopHttp()`, server `close()`, worker `close()`, and runtime `close()` are safe to call repeatedly and concurrently and return the shared in-progress promise |
| Forced timeout | None in v1: shutdown waits for in-flight work to finish rather than aborting it, so no delivery is dropped by a timer |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| `SIGTERM` handled once | Emitted `SIGTERM` against a fake runtime with a blocked close; verified one close call, `Shutdown signal received`, and no exit code while draining | ✅ Passed |
| Repeat signal ignored | Emitted a second `SIGTERM` during the drain; verified one close call and the warning log | ✅ Passed |
| Completion log and exit code | Released the runtime close; verified `Graceful shutdown completed` with `signal`, `process_role`, `component`, `duration_ms`, and exit code `0` | ✅ Passed |
| `SIGINT` and uninstall | Emitted `SIGINT`, verified the completed log, then uninstalled and confirmed both listeners were removed and further emits did nothing | ✅ Passed |
| Failure handling and redaction | Made close reject with an error containing API key, signing secret, and bootstrap key; verified exit code `1`, `Graceful shutdown failed`, `[REDACTED]`, and no plaintext credentials in logs | ✅ Passed |
| HTTP drain | Held a test route open, called `stopHttp()`; verified the listener stopped immediately, a new connection was refused, the in-flight response still returned `200`, and only then did `stopHttp()` resolve | ✅ Passed |
| Resource close | After `running.close()` verified the HTTP server was not listening, ioredis reached `end`, and BullMQ's queue close promise was recorded; concurrent `close()` calls resolved | ✅ Passed |
| Restart under load loses no delivery | With worker concurrency `1`, held delivery #1 in-flight, queued delivery #2, started shutdown; verified shutdown waited, delivery #1 completed `success` with one attempt, delivery #2 stayed `pending` with its job `waiting` in Redis; started a new worker runtime and verified delivery #2 completed `success` with one attempt and exactly two attempts total | ✅ Passed |
| `SIGTERM` on full runtime | Started `PROCESS_ROLE=all`, ingested an event via the API to a held receiver, emitted `SIGTERM`; verified HTTP stopped accepting immediately, the worker stayed open during the active job, then after release the delivery succeeded with one attempt, the worker closed, Redis/queue closed, the completed shutdown log was written, and no credentials/payload appeared in logs | ✅ Passed |
| Focused shutdown suite | `npx vitest run tests/server/graceful-shutdown.test.ts` | ✅ 1 file, 6 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 40 files, 529 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Run the shutdown suite | `npx vitest run tests/server/graceful-shutdown.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Stop a running process gracefully | Send `SIGTERM` (or press Ctrl+C for `SIGINT`) to the running `npm start`/`npm run dev` process |

### Notes

| Topic | Note |
|------|------|
| No schema or dependency change | Only shutdown/lifecycle code and tests changed; Prisma schema, migrations, `package.json`, and lockfile are untouched |
| Drain ordering | HTTP draining and worker draining start together in `all` mode so neither stops accepting new work late; shared Redis/Prisma resources stay open until both finish |
| BullMQ drain semantics | `startDeliveryWorker.close()` relies on BullMQ's non-forced `Worker.close()`, which stops job fetching and waits for active jobs; waiting/delayed jobs remain persisted in Redis |
| Idempotent close fix | `server.close()`, `worker.close()`, and runtime `close()` now share the in-progress promise instead of returning early or marking closed before cleanup finishes |
| Failure-tolerant cleanup | `runShutdownSteps()` attempts every cleanup step and rethrows the first error; `runShutdownStepsConcurrently()` starts independent drains together and waits for all to settle |
| Signal test seam | `installShutdownHandlers` accepts an injectable signal target, so tests emit real `SIGTERM`/`SIGINT` events against an `EventEmitter` without affecting the test process |
| Startup failure cleanup | Existing startup failure paths now use the same failure-tolerant cleanup helper so queue, Redis, and Prisma cleanup still all run if one fails |
| HTTP keep-alive | `server.closeIdleConnections()` runs immediately after `server.close()` so idle keep-alive sockets from clients like `fetch` do not hold shutdown open |
| No forced-exit timer | Shutdown waits for active work; a second signal is ignored and logged. Operators that need a hard kill can send a platform force-kill outside the application |
| Next task | M5.4 — Dependency failures. |

---

## M5.4 — Dependency failures

*Goal:* Define and test behavior for PostgreSQL and Redis outages; rely on fail-fast startup and the sweeper for recovery.

*Done when:* Failure behavior is documented and tested.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Worker Redis fail-fast startup | `startWorkerOnly` now performs the same explicit `connect()` + `ping()` readiness check as the API, using the shared `checkRedisConnection`/`closeRedisClient` helpers, before waiting on BullMQ; previously an unreachable Redis hung in BullMQ's reconnect loop | `BackEnd/src/redis/client.ts`, `BackEnd/src/runtime.ts` |
| 2 | Bounded queue readiness | `DeliveryQueue.waitUntilReady()` races BullMQ readiness against a 5-second timeout so a stalled Redis handshake cannot block startup forever | `BackEnd/src/queue/delivery-queue.ts` |
| 3 | Outage proxy test support | Raw loopback TCP pass-through that drops every active socket and stops listening to simulate a dependency outage, then rebinds the same port without stopping the shared Compose services | `BackEnd/tests/support/tcp-proxy.ts` |
| 4 | Dependency failure tests | Startup fail-fast for PostgreSQL and Redis in API and worker roles; API PostgreSQL outage and recovery; worker PostgreSQL outage with no HTTP send or attempt and sweeper recovery; Redis outage at ingestion with 202 + sweeper recovery; manual retry during Redis outage + sweeper recovery | `BackEnd/tests/server/dependency-failures.test.ts` |
| 5 | Milestone record | Dependency-failure contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Dependency-failure contract

| Item | Behavior |
|------|----------|
| Startup: PostgreSQL unreachable | API, worker, and all-in-one startup reject before listening or consuming jobs. `main.ts` logs `Startup failed` with the redacted error and sets exit code `1`; startup cleanup closes queue/Redis/Prisma resources |
| Startup: Redis unreachable | API, worker, and all-in-one startup reject quickly. API pings its ioredis client; worker pings Redis via `checkRedisConnection` before `DeliveryQueue.waitUntilReady()`, which is additionally bounded to 5 seconds |
| API during PostgreSQL outage | Database-backed routes fail with the D18 `500 internal_error` response (`Internal server error`); no stack traces, connection details, or partial writes appear. The process stays alive and requests succeed again when PostgreSQL returns without a restart |
| Worker during PostgreSQL outage | The D15 claim fails before any HTTP request, so the receiver is not called. BullMQ marks the job failed and removes it (`removeOnFail`), while the delivery row stays `pending`/`retrying` with `attempt_count` unchanged and no attempt row; the failure is logged as `Delivery job failed` with job/delivery IDs |
| Sweeper during either outage | Failed sweep passes reject, log `Delivery sweep failed` with `sweep_id` and a redacted error, and never crash the process. The next pass retries; once the dependency is back, stale `pending`/`retrying` deliveries are re-enqueued with the same deterministic `jobId` and any remaining `next_attempt_at` delay |
| API during Redis outage | Ingestion commits the event and delivery rows in PostgreSQL first and still returns `202` with `{ event_id, delivery_count }`; the enqueue failure logs the warning `Delivery enqueue failed; sweeper will recover` with request/event/delivery/job IDs and a redacted error. Manual retry commits the new pending delivery and returns `201` with `{ delivery_id }`, logging `Manual retry enqueue failed; sweeper will recover` and the source delivery ID |
| Worker/queue during Redis outage | ioredis, BullMQ Queue, and Worker error listeners log structured `error` JSON (`Redis client error`, `Queue error`, `Worker error`); the process stays alive and reconnects. New work is recovered from the database by the sweeper after Redis returns |
| Source of truth | PostgreSQL rows remain authoritative and Redis remains the best-effort queue (D15). No transactional outbox or new retry policy was added; recovery uses the existing 60-second sweeper and at-least-once semantics |
| Reconnect without restart | Prisma's pool, ioredis, and BullMQ reconnect automatically; tests restore the dependency and observe the same process resume delivering without a restart |
| No new API or schema surface | No health-check routes, new error codes, schema changes, migrations, or configuration variables were added |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| API startup PostgreSQL fail-fast | Pointed `DATABASE_URL` at `127.0.0.1:1`; `startServer` rejected within the 5-second test bound | ✅ Passed |
| API startup Redis fail-fast | Pointed `REDIS_URL` at `127.0.0.1:1`; `startServer` rejected within the 5-second test bound | ✅ Passed |
| Worker startup PostgreSQL fail-fast | Pointed `DATABASE_URL` at `127.0.0.1:1`; `startRuntime` (worker role) rejected within the 5-second test bound | ✅ Passed |
| Worker startup Redis fail-fast | Pointed `REDIS_URL` at `127.0.0.1:1`; `startRuntime` (worker role) rejected within the 5-second test bound instead of hanging | ✅ Passed |
| API PostgreSQL outage | Through a TCP outage proxy, `GET /api/v1/events` returned `500 internal_error` in the D18 shape, `POST /api/v1/events` returned the same and committed no event, and after restoring the proxy the same server returned `200` with `total: 0` | ✅ Passed |
| Worker PostgreSQL outage | With PostgreSQL unreachable, an enqueued delivery failed before any HTTP send: receiver saw 0 requests, delivery stayed `pending`/`attempt_count 0`, 0 attempts existed, `Delivery job failed` and `Delivery sweep failed` were logged, and after restoring PostgreSQL the sweeper re-enqueued it and the worker succeeded on attempt 1 | ✅ Passed |
| Ingestion during Redis outage | With Redis unreachable through the proxy, ingestion returned `202` with `delivery_count 1`, the event and pending delivery committed, the warning carried request/event/delivery/job IDs, 0 attempts existed, and after restoring Redis the sweeper re-enqueued the stale delivery and the worker succeeded on attempt 1 | ✅ Passed |
| Manual retry during Redis outage | With Redis unreachable, `POST /api/v1/deliveries/:id/retry` returned `201` for the new delivery, the original stayed `failed`, the new delivery was `pending`/`attempt_count 0`, the warning carried the source delivery ID, and after restoring Redis one sweep pass enqueued its waiting job | ✅ Passed |
| Structured outage logs | Captured Pino JSON during Redis outage contains structured `redis`, `delivery_queue`, and `delivery_worker` records; sweeper failures carry `sweep_id`; no unhandled rejections or process crashes occurred | ✅ Passed |
| Focused suite | `npx vitest run tests/server/dependency-failures.test.ts` | ✅ 1 file, 6 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 41 files, 535 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Run the dependency-failure suite | `npx vitest run tests/server/dependency-failures.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Inspect startup failure logs | Point `DATABASE_URL` or `REDIS_URL` at an unreachable local port and run `npm run dev`; startup logs `Startup failed` as Pino JSON and exits with code 1 |

### Notes

| Topic | Note |
|------|------|
| Worker fail-fast fix | `startWorkerOnly` previously only awaited `deliveryQueue.waitUntilReady()`, which waits on BullMQ's indefinite reconnect loop when Redis is unreachable. It now pings Redis with the same bounded-retry client as the API and keeps a 5-second ceiling on queue readiness |
| Outage simulation | Tests use a loopback TCP proxy in front of the real Compose PostgreSQL and Redis. `outage()` destroys active sockets and stops accepting connections; `restore()` rebinds the same port. Real database and Redis behavior is preserved with no service stop and no database mocking (D22) |
| No outbound request without a claim | The worker claims the delivery before loading event/endpoint data and sending the HTTP request, so a PostgreSQL outage during claim produces no receiver traffic and no attempt row |
| Failed jobs are recoverable | BullMQ's `removeOnFail: true` removes failed job records, but the committed delivery row remains the source of truth; the sweeper re-adds the same deterministic `jobId` with any remaining backoff delay |
| Recovery timing seam | Tests use `startDeliverySweeper` with `intervalMs: 100` and `staleAfterMs: 0` and an explicit `runDeliverySweep` pass to observe recovery immediately; production defaults remain 60 seconds (D15) |
| Pool behavior | Prisma and ioredis re-establish connections automatically after the proxy returns; the tests prove API, worker, and sweeper resume in the same process without restart |
| No schema or dependency change | Only Redis/queue readiness code, outage test support, tests, and docs changed; Prisma schema, migrations, `package.json`, and lockfile are untouched |
| Next task | M5.5 — Hardening tests. |

---

## M5.5 — Hardening tests

*Goal:* Prove M5's operational hardening end to end: shutdown drains active work and preserves retry state, errors use the D18 contract without leaking internals, logs stay structured and redacted, and PostgreSQL/Redis outages fail safely and recover through the sweeper.

*Done when:* Tests pass.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Failure-tolerant cleanup tests | `runShutdownSteps` runs every sequential cleanup step even after a failure and rethrows the first error; `runShutdownStepsConcurrently` starts all drains together, waits for every one to settle, and only then rethrows | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 2 | Shutdown retry-state test | A real worker holds an in-flight delivery, `close()` waits for it, the receiver returns `503`, attempt 1 and delayed retry are committed, the job survives in Redis, and a restarted worker completes attempt 2 with contiguous numbering | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 3 | Parser-fault error mapping and redaction | Malformed JSON returns exact D18 `400 validation_error` and oversized JSON returns `413 payload_too_large`; request IDs match redacted Pino completion logs; no credential, payload, or stack leaks into responses or logs | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 4 | Thrown-error mapping and redaction | A route error carrying credentials and payload/response fields in its message and own properties returns generic `500 internal_error`; the structured error log recursively redacts every sensitive field and string | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 5 | PostgreSQL outage in the full runtime | The all-in-one runtime behind a TCP outage proxy returns D18 `500`s whose request IDs match `Unhandled request error`/`request errored` logs, leaves the delivery pending with no attempt or receiver call, logs redacted sweep failures, and recovers in the same process after restore | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 6 | Redis outage in the full runtime | The all-in-one runtime behind a TCP outage proxy accepts ingestion with `202`, logs a warning with request/event/delivery/job IDs, leaves the delivery pending with no attempts or receiver call, logs structured Redis/queue/worker and sweeper failures, and recovers through the sweeper after restore | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 7 | Log redaction audit across hardening flows | Every captured line is valid Pino JSON, auth/bootstrap headers serialize as `[REDACTED]`, and the combined shutdown, parser, internal-error, and outage logs contain no API keys, bootstrap key, signing secret, database password, payload, or response body | `BackEnd/tests/hardening/hardening-scenarios.test.ts` |
| 8 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Hardening-test contract

| Item | Behavior |
|------|----------|
| Cleanup ordering | Sequential cleanup attempts every step and rethrows the first failure; concurrent cleanup starts every drain before awaiting all settlements |
| Shutdown drain | Non-forced worker `close()` waits for the active job to finish its request and result transaction before closing |
| Retry preservation | A retry scheduled during shutdown keeps `status = retrying`, `attempt_count = 1`, `next_attempt_at`, and its BullMQ job; a restarted worker completes attempt 2 with attempt numbers `1, 2` |
| Parser errors | Malformed JSON is `400 validation_error` (`Request body is not valid JSON`); over-1-MiB JSON is `413 payload_too_large`; both are exact D18 envelopes with `X-Request-Id` and no `details` or stack |
| Internal errors | Unknown errors always return `500 internal_error` (`Internal server error`) with no internal message or stack; every environment behaves identically |
| Log format | Every captured line parses as Pino JSON; request completion/error lines share the response `X-Request-Id` |
| Redaction scope | `Authorization` and `X-Bootstrap-Key` headers, credential-shaped strings, sensitive field names (including attached error fields and nested objects), payloads, and response bodies never appear in logs or error responses |
| PostgreSQL outage | API throws are mapped to D18 `500`s; worker claim failure sends no HTTP request and writes no attempt; sweeper failure is logged and retried; after restore the sweeper re-enqueues and the same runtime delivers successfully |
| Redis outage | Ingestion commits the event and delivery and still returns `202 { event_id, delivery_count }`; enqueue warning carries request/event/delivery/job IDs plus the error; sweeper failure is logged; after restore the sweeper recovers the pending delivery in the same runtime |
| Real dependencies | Outages use the TCP loopback proxy in front of Compose PostgreSQL and Redis (D22); no database or queue is mocked |
| No production change | This slice adds tests only; production code, Prisma schema, migrations, `package.json`, and lockfile are unchanged |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Sequential cleanup tolerance | Ran two failing steps plus succeeding steps through `runShutdownSteps` | ✅ Every step ran in order; first error was rethrown |
| Concurrent cleanup tolerance | Ran three drains where one failed immediately and another waited on a gate | ✅ All started; promise stayed pending until the gated drain finished, then rethrew the first failure |
| Retry state survives shutdown | Held the first attempt's receiver, called `worker.close()`, released with `503`, then restarted a worker | ✅ Close waited; delivery stayed `retrying` with attempt 1 and a live delayed job; attempt 2 succeeded with `attempt_count = 2` and contiguous attempt numbers |
| Shutdown logs traceable and redacted | Inspected `Delivery retry scheduled` and `Delivery succeeded` records and full capture | ✅ Retry/attempt/delivery/job IDs matched; signing secret, payload, and response markers were absent |
| Malformed and oversized bodies | Sent invalid JSON containing credentials/payload and a >1 MiB JSON body to event ingestion | ✅ `400 validation_error` and `413 payload_too_large` D18 bodies; auth headers were `[REDACTED]` in completion logs; no secret, payload, or stack leaked |
| Internal error field redaction | Threw an Error with credentials in its message plus sensitive own/nested properties over HTTP | ✅ Generic `500 internal_error` response; error log had `[REDACTED]` for every sensitive field and string; no marker leaked |
| PostgreSQL outage plus recovery | Ran full `PROCESS_ROLE=all` runtime behind TCP proxy; failed API read/write, enqueued worker job, ran fast sweeper; restored proxy | ✅ Exact D18 `500` bodies with matching request IDs in logs; delivery remained `pending` with 0 attempts and no receiver calls; sweeper errors logged with `sweep_id`; after restore API returned `200` with one event and worker succeeded on attempt 1 |
| Redis outage plus recovery | Ran full `PROCESS_ROLE=all` runtime behind TCP proxy; ingested event during outage; restored proxy | ✅ `202` with `delivery_count = 1` and queue-failure warning; pending delivery had 0 attempts and no receiver call; structured Redis/queue/worker and sweep failure logs present; after restore sweeper recovered and worker succeeded on attempt 1 |
| Outage log redaction | Audited all captured lines and output for both outages | ✅ All JSON; no user API key, bootstrap key, signing secret, database password, payload, or response body appeared; auth headers logged as `[REDACTED]` |
| Focused hardening suite | `npx vitest run tests/hardening/hardening-scenarios.test.ts` | ✅ 1 file, 7 tests passed |
| Full test suite | `npm test` (`vitest run`) | ✅ 42 files, 542 tests passed |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Run the hardening suite | `npx vitest run tests/hardening/hardening-scenarios.test.ts` |
| Run the full suite | `npm test` |
| Build | `npm run build` |
| Confirm no production change | `git diff --stat -- src prisma package.json package-lock.json` |

### Notes

| Topic | Note |
|------|------|
| Test-only slice | No production code, Prisma schema, migration, or dependency changed; the suite locks the behavior delivered by M5.1–M5.4 |
| Real outage simulation | PostgreSQL and Redis outages use `tests/support/tcp-proxy.ts` against the Compose services, so connection pools, BullMQ reconnects, and Prisma failures are real |
| Retry timing | The retry test pins jitter to `0.5` (500 ms) and accepts either `delayed` or `waiting` after shutdown; the second worker waits for the delayed retry naturally, so the suite needs no database time travel |
| Full-runtime recovery | Both outage tests run `PROCESS_ROLE=all` through recovery without restarting the process, complementing M5.4's separate API-only and worker-only outage tests |
| Redaction auditing | Captures cover request completion logs, unhandled-error logs, worker/queue/sweeper errors, and retry success logs; assertions check both absence of raw values and presence of `[REDACTED]` |
| Payload and response safety | Payload and response-body markers are absent from every log and error response, proving D19's default non-logging of bodies |
| No startup change | Fail-fast startup for unreachable PostgreSQL and Redis remains covered by `tests/server/dependency-failures.test.ts`; M5.5 adds the cross-cutting runtime/outage and interaction coverage |
| Next task | M6.1 — Complete the test suite. |

---

## M6.1 — Complete the test suite

*Goal:* Finish unit, integration, API, retry, failure, and security coverage from Details §11, close the remaining end-to-end gaps, and confirm one command runs every suite green.

*Done when:* Every suite is green.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Retry lifecycle acceptance test | Drives a real event through the HTTP API and worker: five 503 attempts with the retry schedule end `failed`, the original delivery and its five attempts remain for audit, `POST /deliveries/:id/retry` creates a new delivery, and the sixth request succeeds with a valid signature | `BackEnd/tests/acceptance/acceptance-scenarios.test.ts` |
| 2 | Multi-endpoint fan-out acceptance test | One event delivers only to the owner's active endpoints whose `event_types` match; inactive, non-matching, soft-deleted, and other-owner endpoints receive nothing; each matching endpoint receives the exact raw payload signed with its own secret | `BackEnd/tests/acceptance/acceptance-scenarios.test.ts` |
| 3 | Secret rotation acceptance test | A delivery before rotation verifies with the original secret; `POST /endpoints/:id/rotate-secret` returns a new secret once; the next delivery verifies only with the rotated secret and rejects the old one | `BackEnd/tests/acceptance/acceptance-scenarios.test.ts` |
| 4 | Default timeout pin | Explicitly asserts the documented 10-second delivery request timeout constant, complementing the existing timeout behavior tests that override it to stay fast | `BackEnd/tests/worker/delivery-request.test.ts` |
| 5 | Integration test cleanup | Removes leftover debug `console.log` lines and worker event listeners from the manual-retry integration test | `BackEnd/tests/integration/manual-retry.test.ts` |
| 6 | One all-tests command | Confirm `npm test` (`vitest run`) runs every suite under `tests/**/*.test.ts` from `BackEnd/`; no new script, dependency, or D37 change is needed | `BackEnd/package.json`, `BackEnd/vitest.config.ts` |
| 7 | Milestone record | Deliverables, coverage contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Test-suite contract

| Item | Behavior |
|------|----------|
| One command | `npm test` from `BackEnd/` runs every `tests/**/*.test.ts` file serially through Vitest after global setup recreates the `webhook_test` schema and applies all migrations |
| Real dependencies | Integration and acceptance suites use Compose PostgreSQL and Redis (D22); no database, queue, or HTTP client is mocked. `npm test` starts no separate app process (D37) |
| Retry lifecycle | Automatic retries use real BullMQ delayed jobs; attempts are numbered `1..5` with `503`/`retryable`, the delivery ends `failed` with `attempt_count = 5`, manual retry returns a new `201` delivery ID, and the new delivery succeeds on attempt 1 while the original stays unchanged |
| Fan-out cardinality | `POST /events` commits one pending delivery per active, non-deleted endpoint owned by the caller whose `event_types` contains the event type; the response `delivery_count` matches the committed deliveries and ignored endpoints receive no request |
| Per-endpoint signatures | Every delivery carries the persistent event ID, a fresh timestamp, and HMAC-SHA256 over `<timestamp>.<rawPayload>` using that endpoint's complete `whsec_` secret; another endpoint's secret fails with `signature_mismatch` |
| Rotation effect | Rotation immediately replaces the stored secret; deliveries queued after rotation use the new secret, the prior request still verifies with the old secret, and endpoint read routes omit the new secret |
| 10-second timeout | `DELIVERY_REQUEST_TIMEOUT_MS` is pinned at `10_000` ms; existing suites cover timeout classification, retry to `failed`, and worker timeout recording |
| Coverage matrix | Unit suites cover auth, CLI, config, schema, signatures, secrets, event parsing, logging, provisioning, classification, and retry policy; integration covers full path, acceptance flows, manual retry, hardening, and dependency outages; API suites sweep all 16 documented routes; retry/failure suites cover backoff, retry classes, network errors, timeouts, unavailable targets, 4xx/5xx/3xx, claims, and response caps; security suites cover SSRF ranges/DNS/pinning/redirects, tampered/replayed signatures, secret handling, and redaction. k6 load testing remains M6.2 |
| No production change | Tests and docs only; production code, Prisma schema, migrations, `package.json`, and lockfile are unchanged |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Automatic retries to failed, then manual retry success | Ran acceptance scenario with the receiver returning `503` five times and then `200`; verified attempts `1..5`, failed state, manual retry `201`, retry success on attempt 1, original audit rows, and exact payload/signature on all six requests | ✅ Passed |
| Multi-endpoint fan-out filtering and signatures | Created two matching endpoints plus inactive, non-matching, soft-deleted, and other-owner endpoints; ingested one event | ✅ `delivery_count = 2`; only matching endpoints received one request each with exact raw payload and their own valid signature; the other secret failed verification |
| Secret rotation affects next delivery | Created endpoint, delivered event 1, rotated secret, delivered event 2 | ✅ Event 1 verified with original secret; rotated secret returned once and omitted from GET; event 2 verified only with rotated secret, old secret rejected as `signature_mismatch` |
| 10-second timeout requirement | Asserted `DELIVERY_REQUEST_TIMEOUT_MS === 10_000` and ran existing timeout behavior tests | ✅ Passed |
| Focused new/changed suites | `npx vitest run tests/acceptance/acceptance-scenarios.test.ts tests/integration/manual-retry.test.ts tests/worker/delivery-request.test.ts` | ✅ 3 files, 15 tests passed |
| Full test suite via one command | `npm test` (`vitest run`) from `BackEnd/` | ✅ 43 files, 546 tests passed (175.89s) |
| Type-check/build | `npm run build` (`prisma generate && tsc`) | ✅ Passed |
| No production change | `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` | ✅ Empty; only tests and docs changed |

### Commands

| Step | Command (from `BackEnd/`) |
|------|---------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Run the new/changed focused suites | `npx vitest run tests/acceptance/acceptance-scenarios.test.ts tests/integration/manual-retry.test.ts tests/worker/delivery-request.test.ts` |
| Run every suite with one command | `npm test` |
| Build | `npm run build` |
| Confirm no production change | `git diff --stat -- src prisma package.json package-lock.json` |

### Notes

| Topic | Note |
|------|------|
| One command | `npm test` already maps to `vitest run` per D37 and Vitest includes every `tests/**/*.test.ts` file. No `test:all` script or dependency was added, so D37 and the lockfile stay untouched |
| Coverage audit | Details §11 categories map to existing suites plus the new acceptance flows: unit (`auth`, `cli`, `config`, `db`, `deliveries`, `endpoints`, `events`, `logging`, `provisioning`, `worker` helpers), integration (`full-path`, `manual-retry`, `acceptance`, `hardening`, `server/dependency-failures`), API (`http/api-contract`, `app`, `auth`, `endpoints`, `events`, `deliveries`, `api-keys`, `error-contract`), retry/failure (`worker/retry-policy`, `classification`, `delivery-request`, `delivery-processor`, `delivery-worker`, `failure-scenarios`, `delivery-sweeper`), and security (`security/ssrf`, `security-scenarios`, `secret-handling`, `redaction`). k6 load testing is explicitly M6.2 |
| Retry timing seam | The acceptance test wires `startServer` and `startDeliveryWorker` directly and injects `retryRandom: () => 0` into the real worker, keeping the full automatic retry cycle fast without adding a production seam or changing runtime behavior. BullMQ still delays and executes the real five-attempt job sequence |
| Two retry tests | The existing `tests/integration/manual-retry.test.ts` keeps its seeded-failure API/ownership check; the new acceptance test complements it by producing the failed delivery through real attempts 1–5 before calling the manual retry route |
| Fan-out cleanup | Ignored endpoints point at distinct paths on the live loopback receivers, so any accidental extra delivery is observable rather than silent; the test asserts both exact request counts and the committed delivery endpoint set |
| Rotation semantics | No dual-secret support was added; the acceptance test locks the documented v1 behavior that rotation immediately replaces the old secret for subsequent deliveries |
| Test-only slice | Production code, Prisma schema, migrations, dependencies, and scripts are unchanged; the suite only adds acceptance coverage, pins the documented timeout, and removes debug output |
| Next task | M6.2 — k6 load test. |

---

## M6.2 — k6 load test

*Goal:* Measure event ingestion and queue drain with k6 and commit a report with throughput, p95/p99 latency, error rate, and environment details, without adding numeric thresholds or a pass/fail gate (D21).

*Done when:* Report is committed with environment details.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | k6 load script | Constant-arrival-rate `POST /api/v1/events` scenario with configurable rate/duration/payload, custom ingestion latency/success/throughput metrics, and teardown that polls the control server until every delivery is terminal; no thresholds (D21) | `LoadTests/k6/ingestion.js` |
| 2 | Load-test stack harness | Starts the compiled real API and worker (`PROCESS_ROLE=all`), provisions a load user and matching endpoint, serves a temporary loopback receiver that returns `200 ok`, and exposes control endpoints for run start, stats, health, and shutdown; prints/writes the session JSON | `LoadTests/stack.mjs` |
| 3 | SSRF-safe local receiver path | Uses the existing test seam to permit only the harness's exact loopback receiver address while the production SSRF classifier remains the default for every other address; no environment variable disables SSRF | `LoadTests/stack.mjs` |
| 4 | Load-test guide | Setup, dedicated schema/Redis index, run commands, k6 variables, stack variables, and Linux `--add-host` note; k6 is invoked directly with `grafana/k6:2.4.0` and no npm script wraps it (D37) | `LoadTests/README.md` |
| 5 | Committed load report | Environment details, methodology, measurement definitions, two measured runs (100 events/s offered and 30 events/s offered), throughput, p95/p99 latency, error rate, queue drain, delivery/receiver outcomes, and reproduction commands | `Docs/load-test-report.md` |
| 6 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Load-test contract

| Item | Behavior |
|------|----------|
| No thresholds | D21 is preserved: the k6 script has no `thresholds`; checks and metrics are reported with no numeric pass/fail gate |
| Ingestion path | k6 sends authenticated JSON `POST /api/v1/events` requests with event type `load.test`; each event fans out to one active matching endpoint (`delivery_count = 1`) |
| Queue drain | k6 setup marks a new measurement window; teardown polls `/control/stats` until `pending` and `retrying` are both zero or the drain timeout expires, then records drain seconds, pipeline seconds, delivery outcomes, and receiver counts |
| Metrics | `ingestion_latency` (Trend, ms), `ingestion_success` (Rate), `ingested_events` / `created_deliveries` counters, `ingestion_throughput_events_per_second`, `delivery_throughput_events_per_second`, `queue_drain_seconds`, `queue_total_pipeline_seconds`, delivery counters, and receiver counters |
| Real dependencies | Uses real PostgreSQL and Redis from Compose through the compiled application modules; no database, queue, or delivery client is mocked |
| Isolation | Dedicated PostgreSQL schema `webhook_load` and Redis index `14` keep the load test away from development data and a running dev worker |
| Harness-only receiver | Temporary loopback receiver returns `200 ok` immediately and records request/header/unique-event counts; it is not production code |
| No production change | Adds load-test harness/report/docs only; production `src`, Prisma schema/migrations, `package.json`, and lockfile are unchanged |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Cover ingestion | Ran `RATE=100`, `DURATION=30s` and `RATE=30`, `DURATION=30s` through the real API with `grafana/k6:2.4.0` | ✅ 3,000 and 901 events ingested, all `202` with `delivery_count = 1` |
| Cover queue drain | k6 teardown polled `/control/stats` until all deliveries reached terminal state; checked receiver accepted every delivery | ✅ Run A: 3,000/3,000 `success`, drain 42.406 s; Run B: 901/901 `success`, drain 0.063 s; 0 failed/retrying/pending, 0 retries (avg 1.0 attempt) |
| Record throughput | Ingestion throughput from events / 30 s window; delivery throughput from total deliveries / full pipeline time | ✅ Run A: 100.0 events/s ingestion, 41.58 deliveries/s pipeline; Run B: 30.03 events/s ingestion, 29.98 deliveries/s pipeline |
| Record p95/p99 latency | k6 custom `ingestion_latency` Trend | ✅ Run A: p95 1.65 s, p99 1.73 s; Run B: p95 79.58 ms, p99 118.45 ms |
| Record error rate | k6 `ingestion_success` and `http_req_failed`; checks; receiver rejection counters | ✅ 0.00% ingestion errors in both runs; 6,004/6,004 and 1,806/1,806 checks passed; receiver 0 rejected, 0 missing headers |
| Environment details committed | Report records OS, CPU, RAM, Node/npm, Docker/Compose, k6 version, PostgreSQL/Redis versions, process role, worker concurrency, schema/Redis index, transport/SSRF policy, logging, payload, and measurement definitions | ✅ `Docs/load-test-report.md` |
| No numeric gate | Script contains no thresholds; both runs exited successfully with metrics only | ✅ D21 preserved |
| Application log health | Scanned harness Pino JSON output from both runs | ✅ 19,507 log lines; 0 `warn`/`error`/`fatal` entries |
| Type-check/build | `npm run build` (required before running harness, which imports compiled `BackEnd/dist`) | ✅ Passed |
| No production change | `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` | ✅ Empty; only `LoadTests/` and docs changed |

### Commands

| Step | Command (from `BackEnd/` unless noted) |
|------|------------------------------------------|
| Start dependencies | `docker compose -f ../Infra/docker-compose.yml up -d --wait` |
| Build app for harness | `npm run build` |
| Migrate load schema | `$env:DATABASE_URL="postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_load"; npm run migrate` |
| Start load stack | `$env:DATABASE_URL="postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_load"; $env:REDIS_URL="redis://localhost:6379/14"; $env:WORKER_CONCURRENCY="5"; node ../LoadTests/stack.mjs` |
| Run k6 (from repo root) | `docker run --rm -v "${PWD}/LoadTests/k6:/scripts:ro" grafana/k6:2.4.0 run /scripts/ingestion.js -e BASE_URL=http://host.docker.internal:3000 -e CONTROL_URL=http://host.docker.internal:3100 -e API_KEY=<key> -e EVENT_TYPE=load.test -e RATE=100 -e DURATION=30s -e DRAIN_TIMEOUT_SECONDS=120` |
| Run sustainable scenario | Same k6 command with `-e RATE=30` |
| Stop stack cleanly | `POST http://127.0.0.1:3100/control/shutdown` or `Ctrl+C` |

### Notes

| Topic | Note |
|------|------|
| k6 invocation | Per D37 there is no npm script wrapping k6; the committed Docker command invokes `grafana/k6:2.4.0` directly |
| Throughput denominator | k6 Counter rates average over the entire run including teardown, so the script records explicit `ingestion_throughput_events_per_second` and `delivery_throughput_events_per_second` gauges; the report uses those definitions |
| Saturation behavior | At 100 events/s offered, ingestion succeeded for all 3,000 events with 0% errors but latency rose to p95 1.65 s / p99 1.73 s and delivery drain sustained 41.58 deliveries/s, leaving 42.406 s of drain after ingestion; at 30 events/s offered the system kept up in real time (drain 63 ms) |
| VU preallocation | Defaults are `max(10, RATE * 2)` pre-allocated VUs and `max(50, RATE * 3)` max VUs; after raising them from the earlier draft, the 100/s run completed all 3,000 scheduled iterations with zero dropped iterations |
| Receiver placement | The loopback receiver runs in the same harness Node process as the API and worker, and k6 runs in a container on the same host; report notes these shared-resource caveats and treats results as environment-specific, not an SLA |
| Header validation only | The load receiver validates method, path, and webhook header shape/counts under load; cryptographic signature verification and tampering coverage remain the M3 test suites |
| SSRF | No production bypass was added; the harness imports the production classifier and allows only its own exact loopback receiver address through the existing dependency-injection seam |
| Load data | The load schema and Redis index are separate from the development stack; the harness leaves its provisioned load user/events/deliveries in the load schema for inspection |
| Cleanup after verification | Shut down the harness via the control endpoint; PostgreSQL and Redis Compose services remain running for later milestones |
| Next task | M6.3 — Deploy. |

---

## M6.3 — Deploy

*Goal:* Deploy the production image to Railway with managed PostgreSQL and Redis, apply migrations and secrets through a documented manual runbook, and prove the public HTTPS URL works end to end.

*Done when:* Public URL works end-to-end. *(Status: complete; live Railway deployment and public-URL verification passed on 2026-12-20.)*

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Production Docker image | Multi-stage `node:24.23.0-alpine` image (D35): `deps` (installs OpenSSL for the Prisma CLI on Alpine) → `build` (placeholder `DATABASE_URL` for `prisma generate`, runs `npm run build`) → `prod-deps` (`npm ci --omit=dev`) → `runtime` (`USER node`, `NODE_ENV=production`, `EXPOSE 3000`, `CMD ["node","dist/main.js"]`). The same image runs both roles through `PROCESS_ROLE` (D36); Prisma CLI stays out of the runtime stage | `BackEnd/Dockerfile`, `BackEnd/.dockerignore` |
| 2 | Production-like Compose stack | Separate `api` and `worker` services from the production image, `postgres:16.16-alpine`, password-protected `redis:7.4.12-alpine` with AOF, one-off `migrate` service built from the Dockerfile `build` stage running `npm run migrate`, healthchecks, `service_completed_successfully` dependency, only the API port published, named volumes, gitignored `.env.prod` template | `Infra/docker-compose.prod.yml`, `Infra/.env.prod.example`, `Infra/.gitignore` |
| 3 | Public-URL smoke test | Dependency-free Node 24 ESM script (built-in `fetch`/`crypto`): requires HTTPS by default (D30), creates its own webhook.site token, creates a temporary endpoint for a unique `deploy.smoke.<random>` event type, ingests a raw-spacing payload, asserts `delivery_count = 1`, waits for a successful delivery and HTTP 200 attempt 1, verifies webhook.site received `POST` `application/json` with byte-exact payload, event ID header, fresh timestamp, and a valid HMAC-SHA256 signature, then soft-deletes the endpoint unless `--keep` | `scripts/deploy-smoke.mjs` |
| 4 | Deployment runbook | Chosen host rationale/topology, production contract, prerequisites, secret generation, manual Railway steps (project, Postgres + TCP proxy, migrations, provisioning, `api` and `worker` services, TCP healthcheck, public domain, smoke test, evidence), service-variable table, local production-Compose verification, self-hosted fallback, repeatable migrations, secret rotation, rollback, monitoring limits, troubleshooting, and M6.3 evidence checklist | `Docs/deployment.md` |
| 5 | Decision and milestone record | D23 updated with the selected target and deployment contract; Phase/todo status records completed live verification; production stack linked from the Infra README | `Docs/decisions.md`, `Docs/Phase.md`, `Docs/todo.md`, `Infra/README.md` |

### Deployment contract

| Item | Behavior |
|------|----------|
| Host | Railway, deployed manually from the dashboard; configuration as code is deprecated for new services, so no `railway.toml`/`railway.json` was added |
| Services | `api` (`PROCESS_ROLE=api`, public HTTPS domain) and `worker` (`PROCESS_ROLE=worker`, no domain) from the same `BackEnd` root directory and Dockerfile |
| Databases | Railway-managed PostgreSQL and Redis, referenced over the private network with `${{Postgres.DATABASE_URL}}` and `${{Redis.REDIS_URL}}` (no public runtime access) |
| Healthcheck | No unauthenticated health route was added (out of v1 scope). `api` uses a Railway TCP healthcheck on the injected port; startup already validates config and connects to PostgreSQL/Redis before listening. `worker` has no listening port and no healthcheck |
| Migrations | `npm run migrate` (`prisma migrate deploy`) from `BackEnd/` on the operator machine against the Postgres public TCP proxy `DATABASE_PUBLIC_URL`, because the runtime image has no Prisma CLI (D35/D37); Compose automates the same step with the `migrate` service |
| Provisioning | `npm run provision -- --email <email>` locally against `DATABASE_PUBLIC_URL` (or `node dist/cli/provision.js` in the Compose API container) prints the first `whk_` key once |
| Secrets | `SECRET_ENCRYPTION_KEY` (standard base64 of exactly 32 bytes) and `BOOTSTRAP_API_KEY` (≥ 32 chars) set on both services as Railway variables; never committed. `ALLOW_INSECURE_HTTP=false`; `PORT` is Railway-injected; `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` covers graceful shutdown (M5.3) |
| Inbound/outbound TLS | Railway terminates inbound TLS at its proxy (D30); outbound endpoint URLs stay HTTPS-only |
| Rollback | Railway deployment rollback/redeploy to the previous active build for both services; migrations are forward-only and are not reversed by an app rollback |
| Verification | `node scripts/deploy-smoke.mjs --base-url https://<domain> --api-key whk_...` printed `SMOKE TEST PASSED` and exited `0` against the live Railway URL on 2026-12-20 |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Production image build config | Reviewed Dockerfile stages, base image tag (`node:24.23.0-alpine` confirmed present via `docker manifest inspect`), production-only runtime dependencies, non-root user, placeholder `DATABASE_URL` for `prisma generate`, and compiled `dist` import resolution against production dependencies | ✅ Static review passed |
| Local type-check/build | `npm run build` in `BackEnd/` with a placeholder `DATABASE_URL` | ✅ Prisma generate + `tsc` passed; compiled imports resolve to production dependencies only |
| Compose file validity | `docker compose -f Infra/docker-compose.prod.yml config` with test values for all secrets | ✅ Valid normalized config; only API port published; `migrate` gated with `service_completed_successfully` |
| Smoke script syntax and argument checks | `node --check scripts/deploy-smoke.mjs`; `--help`; invalid/missing options; HTTP base URL rejected without `--allow-http` | ✅ Passed |
| Smoke script end-to-end logic | Ran against a temporary mock API that created an endpoint, ingested an event, recorded a successful delivery/attempt, and delivered the byte-exact payload with HMAC headers to a real webhook.site token; the script verified receipt, headers, raw payload, and signature and soft-deleted the endpoint | ✅ `SMOKE TEST PASSED` (exit `0`) |
| Production image build and Compose stack | `docker build` / `docker compose -f Infra/docker-compose.prod.yml --env-file .env.prod up -d --build`, migrate, provision, local smoke | ⏳ Not required for the Railway acceptance path; Railway built and ran the production Dockerfile successfully |
| Public URL works end-to-end | Railway deployment from commit `d8b0f50421513d194d070231e47588f229ca3c8f`; `node scripts/deploy-smoke.mjs` against the public URL and webhook.site receiver | ✅ Passed: HTTP 200 delivery, byte-exact JSON, valid HMAC, endpoint cleanup; deployment active in EU West |

### Live Railway evidence (2026-12-20)

| Item | Result |
|------|--------|
| Railway project/services | API `Webhook-Delivery-System`, worker `exquisite-empathy`, PostgreSQL, and Redis all active; API public HTTPS domain is `https://webhook-delivery-system-production-1685a583.up.railway.app` |
| Deployment commit | `d8b0f50421513d194d070231e47588f229ca3c8f` (`M6.5 has been completed, add acceptance audit and record pass/fail evidence`) |
| API startup | `Webhook delivery API listening`, `process_role: api`, Railway-injected `PORT: 8080` |
| Worker startup | `Webhook delivery worker started`, `process_role: worker`, `worker_concurrency: 5` |
| Migrations | `prisma migrate deploy` against Railway `DATABASE_PUBLIC_URL`: `No pending migrations to apply` |
| First production user | `pishak058@gmail.com`, user id `487ddf6e-2f85-4c7e-869a-7e7451ce4fe2`; plaintext API key was generated once and stored outside the repository |
| Public smoke test | `SMOKE TEST PASSED`; delivery reached webhook.site with HTTP 200 on attempt 1, `application/json`, byte-exact payload, valid HMAC signature, and endpoint cleanup |
| Repository safety | No application source, schema, package, lockfile, or runtime configuration was changed for this verification; this follow-up updates documentation only |

### Commands

| Step | Command (from repo root unless noted) |
|------|---------------------------------------|
| Build production image | `docker build -t webhook-delivery-system:m6-3 ./BackEnd` |
| Check smoke script | `node --check scripts/deploy-smoke.mjs`; `node scripts/deploy-smoke.mjs --help` |
| Validate production Compose | `$env:SECRET_ENCRYPTION_KEY="..."; $env:BOOTSTRAP_API_KEY="..."; $env:POSTGRES_PASSWORD="..."; $env:REDIS_PASSWORD="..."; docker compose -f Infra/docker-compose.prod.yml config` |
| Start production Compose | `cd Infra; Copy-Item .env.prod.example .env.prod; docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build` |
| Provision in Compose | `docker compose -f docker-compose.prod.yml --env-file .env.prod exec api node dist/cli/provision.js --email owner@example.com --name "Owner"` |
| Smoke local Compose | `node scripts/deploy-smoke.mjs --base-url http://localhost:3000 --api-key whk_... --allow-http` |
| Apply Railway migrations | From `BackEnd/`: `$env:DATABASE_URL="<Postgres DATABASE_PUBLIC_URL>"; npm run migrate` |
| Provision Railway user | From `BackEnd/`: `$env:DATABASE_URL="<Postgres DATABASE_PUBLIC_URL>"; $env:BOOTSTRAP_API_KEY="..."; npm run provision -- --email owner@example.com --name "Owner"` |
| Smoke public URL | `node scripts/deploy-smoke.mjs --base-url https://<api-public-domain> --api-key whk_...` |
| Stop local prod Compose | `docker compose -f Infra/docker-compose.prod.yml --env-file Infra/.env.prod down` (add `-v` only to wipe volumes) |

### Notes

| Topic | Note |
|------|------|
| Host choice | Railway was selected for managed PostgreSQL/Redis, private service networking, automatic HTTPS domains, GitHub + Dockerfile builds, and a manual dashboard flow that matches the owner's preference to run the deploy themselves |
| Why migrations are external | The runtime stage intentionally omits devDependencies, and the Prisma CLI is a devDependency (D35/D37). Migrations therefore run with `npm run migrate` from an operator machine against Postgres `DATABASE_PUBLIC_URL` (TCP proxy temporarily enabled), or in the Compose `migrate` service built from the `build` stage |
| No app code changes | M6.3 adds the Dockerfile, `.dockerignore`, production Compose stack, smoke script, and documentation only; `BackEnd/src`, Prisma schema/migrations, `package.json`, and `package-lock.json` are unchanged |
| Smoke test design | The script uses no third-party packages or npm script (D37-safe), requires HTTPS by default so it matches the production transport policy (D30), creates its own receiver token, and cleans up by soft-deleting the temporary endpoint |
| Railway draining window | Railway sends `SIGTERM` then `SIGKILL` after `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` (default `0`); setting `30` lets the M5.3 graceful shutdown finish in-flight work during deploys/restarts |
| Docker availability | The authoring environment had the Docker CLI and `desktop-linux` context but the Docker engine/desktop was not running, so the image build and production-Compose run were not executed here. They remain explicit verification steps before or alongside the Railway deploy; the mock-API smoke run covered the script's end-to-end logic and real webhook.site/HMAC verification |
| Public verification complete | M6.3 is ✅ complete: Railway deployment is active and the public smoke test output is recorded above |
| Follow-up | M6.3 live deployment and smoke evidence are complete. Keep the Railway URL and operational verification steps current if the service is redeployed. |

---

## M6.4 — README

*Goal:* Make v1 understandable and runnable from the repository root: architecture, trade-offs, runbook, measured load results, and clear demo entry points.

*Done when:* A reviewer can understand and run the project.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Root README | Reviewer-facing overview: what the system does, demo/key links with an honest pending status for M6.3, and project status | `README.md` |
| 2 | Architecture section | Mermaid `flowchart` diagram of API, worker, PostgreSQL, Redis/BullMQ, sweeper, and receiver; five-step ingestion-to-recovery flow; component responsibilities; data/status model; delivery headers/signature contract; all 16 routes with auth/success status; error envelope | `README.md` |
| 3 | Trade-offs section | Explicit decisions, rationale, costs, and mitigations for at-least-once delivery, HMAC-SHA256 signing, bounded exponential backoff with full jitter, and sweeper vs transactional outbox; plus SSRF pinning and deferred limits | `README.md` |
| 4 | Quick start and runbook | Prerequisites, Compose startup, env/secret generation, `npm ci`, migrations, runnable HTTPS-receiver demo, provisioning, API/worker startup, PowerShell API example, testing commands, production topology summary, migrations/provisioning/smoke, rotation, failure behavior, rollback, and links to the full runbook | `README.md` |
| 5 | Load metrics and scope | Run A/100 eps and Run B/30 eps summary table (throughput, p95/p99, error rate, drain, receiver checks) with environment caveat and no-threshold rule; deferred-work list; repository layout and documentation index | `README.md` |
| 6 | Milestone record | Deliverables, contract, evidence, commands, and notes for this slice | `Docs/todo.md`, `Docs/Phase.md` |

### Documentation contract

| Item | Behavior |
|------|----------|
| Single entry point | Root `README.md` is the reviewer start page; detailed decisions/runbook/report remain linked instead of duplicated out of sync |
| No production change | Docs-only slice: no changes to `BackEnd/src`, Prisma schema/migrations, `package.json`, or lockfile |
| Runnable instructions | Commands use existing D37 npm scripts or committed CLI/scripts; no new npm script, dependency, or wrapper is added |
| Demo link honesty | Live public URL and successful smoke evidence are recorded in the README and deployment runbook |
| Runnable demos now | External-receiver demo command, Postman/Newman collection link, local load-test guide, and deploy smoke script help give the reviewer working paths without inventing links |
| SSRF-accurate demo | The README's demo uses a public HTTPS receiver (`npm run demo -- --url https://webhook.site/<token>`) because production SSRF blocks loopback/private targets; it does not document a loopback bypass |
| Load metrics | Exact committed Run A/B numbers from `Docs/load-test-report.md`; report treated as one-host measurements, not an SLA; no numeric gate |
| Links checked | All relative Markdown targets, heading anchors, fenced code blocks, and referenced npm scripts resolve |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Architecture diagram included | Reviewed `README.md` Mermaid diagram and flow text against D15/D25/D26/D27/D30/D36 and `BackEnd/src` runtime/sweeper/SSRF/signature code | ✅ API → Postgres/Redis → worker → receiver and sweeper recovery are represented accurately |
| Trade-offs required by M6.4 covered | Read `README.md` trade-off sections | ✅ At-least-once, HMAC, backoff, and sweeper vs outbox each include decision, why, cost, and mitigation |
| Runbook included | Reviewed quick start, testing, production topology, deploy verification, secret rotation, failure behavior, rollback, and links to `Docs/deployment.md` | ✅ Reviewer can set up locally, run the demo/API/tests, and follow the deploy runbook |
| Load metrics included | Compared README table with `Docs/load-test-report.md` Runs A/B | ✅ Throughput, p95/p99, error rate, drain, deliveries, attempts, checks, and environment caveat match |
| Demo links and statuses | Reviewed demo/key-links table and Project status table | ✅ Live URL and smoke result recorded; runnable demo/Postman/load/runbook links present |
| Links, anchors, fences, and commands | Node check parsed all relative links/anchors, counted fences, and checked referenced npm scripts against `BackEnd/package.json` | ✅ 48 relative links, 31 heading anchors, 24 balanced fences, all scripts resolve (0 broken) |
| Verifier and smoke help still run | `npm run verify-webhook -- --self-test` from `BackEnd/`; `node scripts/deploy-smoke.mjs --help` from repo root | ✅ 9/9 verifier cases passed; smoke options printed |
| No production change | `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` and `git diff --check` | ✅ Empty production diff; no whitespace errors |
| End-to-end execution in this slice | Docker engine was unavailable in the authoring session, so local Compose/demo/k6/load tests were not re-executed here | ⏳ Not re-run; runtime evidence remains M6.1 (546 tests), M6.2 (load report), and M6.3 smoke-script logic tests; no code changed |

### Commands

| Step | Command |
|------|---------|
| Verify README links/anchors/fences/scripts | Node check over `README.md` (48 relative links, 31 anchors, 24 fences, `BackEnd/package.json` scripts) |
| Verify signature self-test | From `BackEnd/`: `npm run verify-webhook -- --self-test` |
| Check smoke-test help | From repo root: `node scripts/deploy-smoke.mjs --help` |
| Check whitespace | From repo root: `git diff --check` |
| Confirm no production change | From repo root: `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` |
| Run documented local flow | From repo root: `docker compose -f Infra/docker-compose.yml up -d --wait`, then follow `README.md` Quick start from `BackEnd/` |

### Notes

| Topic | Note |
|------|------|
| Docs-only slice | Adds root `README.md` and updates the M6.4 milestone records; no production, schema, package, or lockfile changes |
| Live deploy complete | M6.3 is ✅; the Railway URL, deployment commit, provisioning result, and public smoke output are recorded in this file and `Docs/deployment.md` |
| Demo command nuance | The README uses the external-receiver form of `npm run demo` (`--url https://...`); the M1.9 loopback default predates production SSRF validation (M3) and loopback targets are now blocked by the production classifier |
| SSRF wording | README describes the exact v1 blocked ranges rather than claiming all non-public IP space is blocked; deferred ranges/scopes remain as documented in `Docs/decisions.md` |
| Verifier check | `npm run verify-webhook -- --self-test` still passes 9/9 cases (valid, freshness boundary, bad signature, wrong secret, stale/future timestamp, tampered body/timestamp, malformed signature) |
| Environment limit | Docker engine was unavailable during this authoring session, so README setup commands were checked statically against source/package scripts and prior recorded evidence rather than re-executed end to end here |
| Next task | Complete M6.3 manual Railway deploy and record public smoke evidence; then M6.5 — Acceptance audit. |

---

## M6.5 — Acceptance audit

*Goal:* Walk Details §11, confirm scope, and list residual gaps honestly.

*Done when:* Pass/fail evidence is recorded.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Acceptance audit | Line-by-line walk of all 58 Details §11 criteria across 11 categories with verdicts and file/test evidence; verdict summary; residual gaps, explicit v1 deferrals, wording nuances; fresh verification results; sign-off | `Docs/acceptance-audit.md` |
| 2 | Fresh verification | Local Compose PostgreSQL 16.16 / Redis 7.4.12 healthy; `npm test` 43 files / 546 tests passed (139.79 s); verifier self-test 9/9; Postman collection counted at 6 folders / 81 requests; k6 report reviewed | `Docs/acceptance-audit.md` |
| 3 | Status updates | README status, testing note, docs index, and Project status; Phase M6.5 marked complete; todo table/current-milestone and this record | `README.md`, `Docs/Phase.md`, `Docs/todo.md` |

### Audit contract

| Item | Behavior |
|------|----------|
| Verdict rule | Pass/fail only against Details §11 criteria; explicit deferrals marked with decision IDs; no fabricated live evidence |
| Evidence standard | Every criterion cites implementation and/or test files, plus the fresh command result where one was executed |
| No production change | Docs-only slice: no changes to `BackEnd/src`, Prisma schema/migrations, `package.json`, lockfile, `Infra/`, `LoadTests/`, `Postman/`, or `scripts/` |
| Honesty about live deploy | All 58 §11 criteria pass locally; M6.3 public deploy/smoke stays open and is listed as the single open delivery gap |
| Not re-run | k6, Newman, production Docker build, and Railway deploy were not re-run; cited from committed reports and prior milestone records |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| §11 walkthrough | Counted 58 criteria (4 Scope, 9 Authentication and API Keys, 4 Event Ingestion, 6 Endpoint Management, 5 Delivery Tracking, 8 Retry and DLQ, 4 Signatures and Deduplication, 5 Security, 4 Queue and Workers, 7 Testing, 2 Performance) and mapped each to source and test evidence | ✅ 58/58 pass, 0 fail |
| Fresh test run | `docker compose -f Infra/docker-compose.yml up -d --wait`; `npm test` from `BackEnd/` | ✅ 43 test files / 546 tests passed in 139.79 s |
| Verifier self-test | `npm run verify-webhook -- --self-test` from `BackEnd/` | ✅ 9/9 cases behaved as expected |
| Postman static count | Node count of collection folders and requests | ✅ 6 folders / 81 requests |
| Requirement nuances | Reviewed full jitter, per-delivery queue jobs, manual retry new row, receiver-side replay tolerance, and 1 MiB body cap against D10/D12/D13/D15/D29 | ✅ Documented as pass with interpretation notes |
| Residual gaps | Reconciled audit against the completed M6.3 Railway deployment and D4a/D13/D15/D17/D20/D21/D33 deferrals | ✅ Listed honestly; M6.3 is closed |
| No production change | `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` and `git diff --check` | ✅ Empty production diff; no whitespace errors |

### Commands

| Step | Command |
|------|---------|
| Start dependencies | From repo root: `docker compose -f Infra/docker-compose.yml up -d --wait` |
| Run every test | From `BackEnd/`: `npm test` |
| Verify signature self-test | From `BackEnd/`: `npm run verify-webhook -- --self-test` |
| Check whitespace | From repo root: `git diff --check` |
| Confirm no production change | From repo root: `git diff --stat -- BackEnd/src BackEnd/prisma BackEnd/package.json BackEnd/package-lock.json` |

### Notes

| Topic | Note |
|------|------|
| Docs-only slice | Adds `Docs/acceptance-audit.md` and updates `README.md`, `Docs/Phase.md`, and `Docs/todo.md`; no production, schema, package, lockfile, Infra, LoadTests, Postman, or script changes |
| Verdict | 58 of 58 Details §11 criteria pass against the committed codebase and local stack; no §11 failure |
| Open gap | No M6.3 deployment gap remains; public Railway deployment and smoke evidence are recorded |
| Environment | Docker engine was running in this audit, so the Compose PostgreSQL/Redis stack was started and the full suite was re-executed fresh; the production image build was not run |
| k6/Newman | Not re-run in M6.5; results cited from committed `Docs/load-test-report.md` and the M4.5 record |
| M6.5 complete | M6.5 done-when is pass/fail evidence recorded, which `Docs/acceptance-audit.md` satisfies even while M6.3's external deploy verification remains open |
| Next task | Complete M6.3 manual Railway deploy and record `SMOKE TEST PASSED` in `Docs/todo.md` M6.3; mark M6.3 ✅ in `Docs/todo.md` and `Docs/Phase.md`. |

---

# v2 Frontend Todo

Frontend phases live in `Docs/Phase.md` under "Webhook Delivery System — v2 Frontend Phase Plan"; design and product truth live in `Docs/Details.md`. All frontend records stay in these existing docs (no new markdown files).

## F0 — Design definition and decisions

*Goal:* settle the visual world, layout, tokens, component vocabulary, and open product/technical details before more UI code is written, in collaboration with the owner.

*Done when:* design direction agreed; design spec recorded in `Docs/Details.md`; open decisions resolved; owner approves.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Product context | Platform, stack, users, purpose, positioning, operating context, API constraints, principles, accessibility | `Docs/Details.md` |
| 2 | Design specification | Direction contract (Dispatch ledger; sidebar + dense tables; calm precise ops tool), tokens, layout, component vocabulary, screen specs, states, accessibility, F0 technical decisions | `Docs/Details.md` |
| 3 | Frontend phase plan | F0–F6 phases recorded alongside the v1 milestones | `Docs/Phase.md` |

### Acceptance evidence

| Done-when criterion | Verification performed | Result |
|---------------------|------------------------|--------|
| Design direction agreed | Owner answered direction, layout/density, and tone questions | ✅ Dispatch ledger, sidebar + dense tables, calm precise ops tool |
| Design spec recorded | Tokens, components, screens, and technical decisions written into existing docs | ✅ `Docs/Details.md` |
| Open decisions resolved | API base, key storage, error parsing, polling, dialogs, secret handling, pagination, styling, admin scope recorded | ✅ `Docs/Details.md` §9 of design spec |
| Owner approval | Owner selected "Approve — start F1" | ✅ Approved as written on 2026-12-20 |

### Notes

| Topic | Note |
|-------|------|
| No code in F0 | F0 was documentation and owner review only; draft frontend pages were held until sign-off |
| Design record | Kept in existing `Docs/Details.md` instead of a new markdown file |
| Next task | F1 — scaffold, design system, API client, connection shell. |

---

## F1 — Scaffold, design system, API client, connection shell

*Goal:* a runnable React + TypeScript + Vite app with the approved design tokens, shared UI primitives, typed API layer, auth-based connection screen, and authenticated layout shell.

*Done when:* tests for API error parsing, key storage, validation helpers, and connect flow pass; `npm run build` passes; demo connects with a real provisioned key and shows the shell; phase reviewed.

*Status:* 🔍 In review — automated gates green; local-stack proxy and browser demo passed on 2026-12-20; owner review pending.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | Vite + React + TypeScript scaffold | Pinned React 19.3.1, TypeScript 7.0.2, Vite 8.4.4, React Router 7.18.8, TanStack Query 5.108.9, lucide-react 1.94.0; Vitest 5.1.2 + jsdom + Testing Library; Node `>=24 <25` | `FrontEnd/package.json`, `FrontEnd/package-lock.json`, `FrontEnd/tsconfig.json`, `FrontEnd/index.html` |
| 2 | Dev proxy and test config | `/api` proxied to `http://localhost:3000` default via `VITE_API_PROXY_TARGET`; jsdom setup file | `FrontEnd/vite.config.ts`, `FrontEnd/vitest.config.ts`, `FrontEnd/src/test/setup.ts`, `FrontEnd/.env.example` |
| 3 | Design system | Approved tokens, base styles, responsive shell, focus/selection/scrollbars, reduced-motion rules, component styles | `FrontEnd/src/styles.css` |
| 4 | Shared primitives | Button, PageHeader, Panel, ErrorBanner, Callout, StatusBadge, ClassificationBadge, EmptyState, Skeleton/TableSkeleton, CopyButton, Toggle, Pagination, JsonBlock, Dialog, ConfirmDialog, SecretDialog | `FrontEnd/src/components/ui.tsx` |
| 5 | Authenticated layout shell | Skip link, ink sidebar, Overview/Endpoints/Events/Deliveries nav, connection card, disconnect, mobile top bar | `FrontEnd/src/components/Layout.tsx` |
| 6 | Typed API client | All 13 dashboard user routes, D18 envelope parsing with `details.issues`, network error mapping, `204` handling, global `401` event | `FrontEnd/src/lib/api.ts`, `FrontEnd/src/lib/types.ts` |
| 7 | Session + auth state | `sessionStorage` key `wds.dashboard.apiKey` with storage-blocked guards; validates key via `GET /api/v1/endpoints?limit=1` before storing; clears cache on disconnect/401 | `FrontEnd/src/lib/session.ts`, `FrontEnd/src/auth/AuthContext.tsx` |
| 8 | Connect screen, guards, routing | Show/hide key, friendly `401`/`403`/network errors, redirect back to requested route; placeholders for F2–F5; not-found route | `FrontEnd/src/pages/ConnectPage.tsx`, `FrontEnd/src/pages/NotFoundPage.tsx`, `FrontEnd/src/pages/PlaceholderPage.tsx`, `FrontEnd/src/App.tsx`, `FrontEnd/src/main.tsx` |
| 9 | Helpers and tests | Format/validation helpers; API, session, validation, format tests and connect-flow component tests | `FrontEnd/src/lib/format.ts`, `FrontEnd/src/lib/validation.ts`, `FrontEnd/src/lib/{api,session,validation,format}.test.ts`, `FrontEnd/src/pages/ConnectPage.test.tsx` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Typecheck | `npm run typecheck` in `FrontEnd/` | ✅ Pass (0 errors) |
| Unit/component tests | `npm test` in `FrontEnd/` | ✅ Pass — 5 files, 42 tests |
| Production build | `npm run build` in `FrontEnd/` | ✅ Pass — 2290 modules; JS 302.61 kB (95.55 kB gzip), CSS 18.82 kB (4.80 kB gzip) |
| API error parsing | Tests cover D18 envelope, `details.issues`, field mapping, non-JSON fallback, network failure, explicit-key 401 suppression, stored-key 401 event | ✅ Pass |
| Key storage | Tests cover set/get/clear, whitespace-as-missing, storage throwing | ✅ Pass |
| Validation helpers | Tests cover event types bounds/dedupe, payload JSON/object/array/1 MiB cap, event type bounds, URL shape/credentials/fragment/length | ✅ Pass |
| Connect flow | Tests cover empty key, 401 message, 403 bootstrap explanation, successful validation/storage/redirect, restore + disconnect, unauthorized event return | ✅ Pass |
| Local stack | Compose PostgreSQL and Redis already healthy; `npm run migrate` confirmed no pending migrations; backend `PROCESS_ROLE=all npm run dev` served `http://localhost:3000` (`/api/v1/endpoints?limit=1` unauthenticated → `401`); Vite dev server served `http://127.0.0.1:5173`. | ✅ Pass |
| Dev proxy | Through `http://127.0.0.1:5173/api/v1/endpoints?limit=1`: freshly provisioned `whk_` key → `200` `{"data":[],"pagination":{"limit":1,"offset":0,"total":0}}`; invalid `whk_` key → `401` `{"error":{"code":"unauthorized","message":"Missing or invalid credentials"}}`. | ✅ Pass |
| Browser connect demo | Headless Chrome (CDP) on the Vite dev server with a freshly provisioned `whk_` key: unauthenticated `/deliveries` redirected to `/connect` with nothing stored; invalid key showed "That API key was not accepted..." and stored nothing; valid key stored the key, returned to `/deliveries`, showed `Connected`, all four nav items with the active item marked, and never exposed the key in page text; unknown route rendered "Page not found"; disconnect returned to `/connect` and cleared the key; a stored key restored the shell at `/`; 0 console exceptions. | ✅ Pass |
| Stored-key 401 | Verified by unit/component tests covering the global `401` event clearing session/cache and returning to `/connect`; on the F1 placeholder shell a page reload makes no API call, so the event fires on the first authenticated request in F2+. | ✅ Pass (covered by tests; browser caveat noted) |
| Owner review | F1 presented at phase gate | ⏳ Pending |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck | From `FrontEnd/`: `npm run typecheck` |
| Run tests | From `FrontEnd/`: `npm test` |
| Production build | From `FrontEnd/`: `npm run build` |
| Local demo | Start Compose (`docker compose -f Infra/docker-compose.yml up -d --wait`), backend (`PROCESS_ROLE=all npm run dev`), provision a `whk_` key (`npm run provision -- --email <email> --name <name>`), then `npm run dev` in `FrontEnd/` and open `http://localhost:5173` |
| Proxy check | `curl -i "http://127.0.0.1:5173/api/v1/endpoints?limit=1" -H "Authorization: Bearer <whk_key>"` returns `200`; an invalid key returns `401` with the D18 error envelope |

### Notes

| Topic | Note |
|-------|------|
| Scope discipline | F2–F5 draft pages were removed; authenticated routes show placeholders until each phase starts |
| API coverage | 13 user routes covered; the 3 bootstrap `/api-keys` routes are intentionally out of scope |
| Auth race avoidance | The API module reads `sessionStorage` directly; global `401` clears session/cache via a window event |
| Stored-key 401 caveat | On the F1 placeholder shell no API call runs on load, so a stale stored key is only rejected when the first authenticated request fires; covered by unit/component tests until F2 adds real queries |
| Local demo environment | Windows + Chrome headless via CDP, 1440×900; temporary E2E script lived in the OS temp folder, not in the repo; provisioned verification keys were not committed or printed |
| Design reference | `Docs/Details.md` (v2 Product Context + F0 Design Specification); phase plan in `Docs/Phase.md` |
| Next task | Owner reviews F1 evidence and signs off before F2 starts. |

---

## F2 — Overview dashboard

*Goal:* an operational overview built from real API data.

*Done when:* tests cover stat aggregation and overview rendering states; demo shows real data from a local stack; phase reviewed.

*Status:* 🔍 In review — F2.1, F2.2, and F2.3 automated checks and local-stack browser demo passed (2026-12-20); owner review pending.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | F2.1 — Overview data and polling | `overviewQueryKeys`, `fetchDeliveryStats()` (five `limit=1` delivery calls), `hasInFlightStats()`, `overviewStatsRefetchInterval()` (5 s while in flight), `recentDeliveriesRefetchInterval()` (4 s while in flight), `computeHealthSegments()` (guards against concurrent count drift), `healthSummaryLabel()` | `FrontEnd/src/lib/overview.ts` |
| 2 | F2.2 — Overview screen | Header actions ("New endpoint" → `/endpoints?new=1`, "Send event" → `/events?new=1`); Recent deliveries table (last 7, status badge, delivery short ID + copy, event short ID link, `n / 5`, relative time, View all); Recent events feed (last 5, type link, payload preview, relative time, View all); Delivery health stacked proportion bar + linked status legend (`/deliveries?status=...`) + total line; Workspace totals (endpoints, events, deliveries) with API pagination-totals note; loading skeletons, teaching empty states, per-panel error banners with retry, accessible unavailable totals | `FrontEnd/src/pages/OverviewPage.tsx`, `FrontEnd/src/App.tsx` |
| 3 | F2.2 — Overview styles | Two-column operational grid collapsing below 1080px, ID stack, event feed, stacked health bar + legend, workspace rows using existing design tokens | `FrontEnd/src/styles.css` |
| 4 | F2.3 — Tests | Unit tests for five-call stats aggregation, polling intervals, and health segment computation; component tests for loading skeletons, empty states, real content, per-panel error/retry recovery, and terminal copy; updated connect-flow restore test to stub Overview API calls | `FrontEnd/src/lib/overview.test.ts`, `FrontEnd/src/pages/OverviewPage.test.tsx`, `FrontEnd/src/pages/ConnectPage.test.tsx` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Typecheck | `npm run typecheck` in `FrontEnd/` | ✅ Pass (0 errors) |
| Unit/component tests | `npm test` in `FrontEnd/` | ✅ Pass — 7 files, 51 tests |
| Production build | `npm run build` in `FrontEnd/` | ✅ Pass — 2292 modules; JS 322.95 kB (101.12 kB gzip), CSS 23.05 kB (5.49 kB gzip) |
| F2.1 data & polling | `src/lib/overview.test.ts` checks five exact `limit=1` delivery URLs, polling stops when terminal (`false`), polls at 5 s / 4 s when in flight, and segment percentages handle zero and drifting totals | ✅ Pass |
| F2.2 overview states | `src/pages/OverviewPage.test.tsx` covers loading skeletons, empty workspace, real data across all four panels, linked status counts, header/view-all links, per-panel error recovery via retry, and terminal vs live descriptions | ✅ Pass |
| Existing connect tests | `src/pages/ConnectPage.test.tsx` updated restore test to stub Overview fetches | ✅ Pass (8/8 tests) |
| Local-stack live demo | Compose PostgreSQL 16.16 and Redis 7.4.12 healthy; `npm run migrate` confirmed no pending migrations; backend `node dist/main.js` served `http://localhost:3000`; Vite dev server proxied `http://localhost:5173/api` (unauthenticated → `401`). Seeded a fresh `whk_` demo user with 5 endpoints (active 200, active 500/404, inactive) and 6 events (including zero-match). Headless Chrome (CDP) at `1440×900` and `390×844` verified all four panels, linked status counts (`/deliveries?status=...`), workspace totals, header links, zero page overflow, zero leaked API key in DOM, 0 console errors, and 0 page exceptions. | ✅ Pass |
| Live in-flight polling | Sent an `order.paid` event while running `PROCESS_ROLE=api` so Overview rendered `1 pending` (`33%` emerald / `17%` slate / `50%` crimson) with `"Auto-refreshing every 4s while deliveries are in flight."` and `"Auto-refreshing every 5s while in flight."`. Started `PROCESS_ROLE=worker` with no page reload: Overview polled (6 API calls), updated `4a188726` from `Pending` `0 / 5` to `Success` `1 / 5` in `5,002 ms` (`50%` / `50%`), restored terminal descriptions, and made `0` extra requests over the next `6 s`. | ✅ Pass |
| Stored-key 401 redirect (browser) | Set an invalid `wds.dashboard.apiKey` in `sessionStorage` and navigated to `/`: Overview's initial API request returned `401`, cleared `sessionStorage`, and redirected to `/connect` (resolving the F1 placeholder caveat). | ✅ Pass |
| Owner review | F2 presented for review | ⏳ Pending |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck | From `FrontEnd/`: `npm run typecheck` |
| Run tests | From `FrontEnd/`: `npm test` |
| Production build | From `FrontEnd/`: `npm run build` |
| Local demo | Start Docker Compose (`docker compose -f Infra/docker-compose.yml up -d --wait`), backend (`PROCESS_ROLE=all npm run dev`), and frontend (`npm run dev` in `FrontEnd/`); connect with a provisioned `whk_` key and verify Overview panels and in-flight polling |

### Notes

| Topic | Note |
|-------|------|
| Event total reuse | The Workspace Events total reads `recentEventsQuery.data?.pagination.total` so Overview avoids an extra redundant `GET /api/v1/events?limit=1` request |
| Drift guard | `computeHealthSegments()` divides by `Math.max(stats.total, sum)` so the stacked bar never overflows 100% if a delivery transitions status between the five `limit=1` requests |
| Scope discipline | No backend changes and no F3–F5 screens were added; links target the documented routes (`/endpoints?new=1`, `/events?new=1`, `/events/:id`, `/deliveries`, `/deliveries/:id`, `/deliveries?status=...`) |
| Next task | Review F2 evidence and sign off, then proceed to F3 — Endpoint management. |

## F3 — Endpoint management

*Goal:* full endpoint CRUD and signing-secret handling through the UI.

*Done when:* tests cover event-type parsing/validation and endpoint form/dialog behaviors; demo creates, edits, rotates, toggles, deletes an endpoint against the real API; phase reviewed.

*Status:* 🔍 In review — F3.1, F3.2, F3.3, and F3.4 automated checks and live-stack browser demo passed (2026-12-20); owner review pending.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | F3.1 — Endpoint list and pagination | 20-per-page paginated endpoint table with `keepPreviousData`, truncated mono URLs with full tooltips, event-type chips (max 3 + `+N` overflow chip, empty label), active toggle + text label, relative updated time, icon row actions (Edit / Rotate secret / Delete), loading skeletons, teaching empty state, error retry | `FrontEnd/src/pages/EndpointsPage.tsx`, `FrontEnd/src/App.tsx` |
| 2 | F3.2 — Create and edit forms | Inline "New endpoint" panel (toggled by header button or `?new=1`) and inline table edit row; reuses `validateEndpointUrl`, `parseEventTypesInput`, `formatEventTypesInput`; surfaces backend `validation_error` field issues and `ssrf_blocked` on both banner and URL field | `FrontEnd/src/pages/EndpointsPage.tsx` |
| 3 | F3.3 — Secrets and lifecycle actions | Native `SecretDialog` on create and rotate-secret (copy button, "shown once" warning, cleared from state on close); `ConfirmDialog` for rotate-secret and danger soft delete (steps back one page when deleting last row on page > 1); row-scoped pending/disabled toggle with error banner | `FrontEnd/src/pages/EndpointsPage.tsx` |
| 4 | F3 styles | Inline form grid (collapsing below 1080px), edit row tint, truncated URL cell, chip/overflow pills, toggle cell, row action spacing using existing design tokens | `FrontEnd/src/styles.css` |
| 5 | F3.4 — Tests & jsdom dialog polyfill | Minimal `HTMLDialogElement.showModal`/`close` polyfill in test setup; 8 component tests covering skeleton, empty/`?new=1`, chips + pagination, client validation + `ssrf_blocked`, create + one-time secret drop, inline edit + toggle error recovery, rotate secret dialog, soft delete page step-back; updated `ConnectPage.test.tsx` `/endpoints` auth test to stub fetch | `FrontEnd/src/test/setup.ts`, `FrontEnd/src/pages/EndpointsPage.test.tsx`, `FrontEnd/src/pages/ConnectPage.test.tsx` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Typecheck | `npm run typecheck` in `FrontEnd/` | ✅ Pass (0 errors) |
| Unit/component tests | `npm test` in `FrontEnd/` | ✅ Pass — 8 files, 59 tests |
| Production build | `npm run build` in `FrontEnd/` | ✅ Pass — 2294 modules; JS 339.77 kB (105.54 kB gzip), CSS 24.33 kB (5.69 kB gzip) |
| F3.1–F3.3 live-stack demo | Headless Chrome (CDP) against local Compose + backend (`:3000`) + Vite proxy (`:5173`) with a fresh `whk_` demo user: empty state, `ssrf_blocked` on `https://127.0.0.1/hook`, create `https://postman-echo.com/post` with 4 event types (`+1` overflow chip) + one-time `whsec_` secret dialog (dropped on close), toggle Inactive/Active, inline edit URL, rotate secret confirmation + new `whsec_` secret (dropped on close), mobile `390×844` check (`overflow: false`), soft delete confirmation returning to empty state; 0 console errors, 0 page exceptions | ✅ Pass |
| Owner review | F3 presented for review | ⏳ Pending |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck | From `FrontEnd/`: `npm run typecheck` |
| Run tests | From `FrontEnd/`: `npm test` |
| Production build | From `FrontEnd/`: `npm run build` |
| Local demo | Open `http://localhost:5173/endpoints` against Compose + backend + Vite with a provisioned `whk_` key |

### Notes

| Topic | Note |
|-------|------|
| Overview invalidation | Create, edit, toggle, rotate, and delete invalidate `["endpoints"]` and `overviewQueryKeys.endpointsTotal` so Overview stays accurate |
| Secret hygiene | `revealedSecret` is held only while `SecretDialog` is open and cleared immediately in `onClose` |
| Next task | Review F3 evidence and sign off, then proceed to F4 — Events list, detail, and send-event composer. |

## F4 — Events list, detail, and send-event composer

*Goal:* browse events and ingest events from the dashboard.

*Done when:* tests cover payload parsing/validation and composer result/error states; demo sends an event and opens its detail; phase reviewed.

*Status:* 🔍 Implementation and automated verification complete (2026-12-20); local-stack walkthrough and owner review pending. The sandbox does not have Docker, PostgreSQL, or Redis available, so the real-API demo could not be run here.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | F4.1 — Event list | 20-per-page event table with linked type and ID, short ID + copy, payload preview, received time, pagination, loading skeleton, teaching empty state, and retryable error banner | `FrontEnd/src/pages/EventsPage.tsx` |
| 2 | F4.2 — Event detail | Owner-scoped API detail view with full ID copy, event type/time, pretty JSON + copy, receiver guidance for event ID/signature/raw body/`whsec_` secret/deduplication, deliveries link, loading and not-found/error states | `FrontEnd/src/pages/EventsPage.tsx`, `FrontEnd/src/App.tsx` |
| 3 | F4.3 — Send-event composer | Inline form (also opened by `?new=1`) with sample helper, 1–100 character type validation, JSON object/array validation and 1 MiB client cap, field-level backend issue mapping, and `202` result with copy, zero-match guidance, event/delivery links, and query invalidation | `FrontEnd/src/pages/EventsPage.tsx` |
| 4 | F4 responsive styles | Responsive event table and detail layout; composer, metadata, result, and verification callout styles use existing tokens | `FrontEnd/src/styles.css` |
| 5 | F4.4 — Tests | Seven component tests cover list rows/links and pagination display, empty/error states, composer validation/sample, `202` result and zero-match guidance, backend field issue, detail metadata/payload/verification, and not-found state; existing payload parser tests remain in `validation.test.ts` | `FrontEnd/src/pages/EventsPage.test.tsx`, `FrontEnd/src/lib/validation.test.ts` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Typecheck | `npm run build` in `FrontEnd/` (`tsc --noEmit` runs first) | ✅ Pass (0 errors) |
| Unit/component tests | `npm test -- --reporter=dot` in `FrontEnd/` | ✅ Pass — 9 files, 66 tests |
| Production build | `npm run build` in `FrontEnd/` | ✅ Pass — 2295 modules; JS 350.81 kB (107.84 kB gzip), CSS 26.24 kB (6.03 kB gzip) |
| Whitespace check | `git diff --check` | ✅ Pass |
| F4.1–F4.3 UI walkthrough against live API | Not run: Docker is not installed; PostgreSQL and Redis are unavailable in this sandbox | ⏸ Pending local-stack environment |
| Owner review | F4 presented for review | ⏳ Pending |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck + production build | From `FrontEnd/`: `npm run build` |
| Run tests | From `FrontEnd/`: `npm test` |
| Local demo | Open `http://localhost:5173/events?new=1` against Compose + backend + Vite with a provisioned `whk_` key; send an event, open its detail, and inspect the payload and deliveries link |

### Notes

| Topic | Note |
|-------|------|
| Query invalidation | Event ingestion invalidates `events`, `deliveries`, recent events/deliveries, and overview delivery statistics. |
| Live demo limitation | `docker`/`docker compose`, PostgreSQL, and Redis were not present in the task sandbox; no third-party receiver was used. |
| Next task | Complete the local-stack walkthrough and owner review, then proceed to F5 — Deliveries list, detail, attempts timeline, and manual retry. |

## F5 — Deliveries list, detail, attempts timeline, manual retry

*Goal:* inspect delivery state and retry failed deliveries.

*Done when:* tests cover retry flow and attempts rendering; demo covers a failing endpoint through retry to success; phase reviewed.

*Status:* ✅ Implementation, automated verification, owner-confirmed local-stack walkthrough, and owner review complete (2026-12-20). The live stack was tested locally by the owner; it was not rerun in this sandbox because Docker, PostgreSQL, and Redis are unavailable here.

### Deliverables

| # | Deliverable | Detail | File |
|---|-------------|--------|------|
| 1 | F5.1 — Deliveries list | Paginated 20-per-page table; All/Pending/Retrying/Success/Failed status tabs synced to `?status=`; delivery/event links, endpoint ID, attempts `n / 5`, updated time, loading/empty/error states; polls every 3 seconds while the selected filter or a displayed row is pending/retrying | `FrontEnd/src/pages/DeliveriesPage.tsx` |
| 2 | F5.2 — Detail and related records | Summary metadata plus event payload and endpoint URL/state; calm note when the soft-deleted endpoint returns 404; missing/foreign delivery 404 state; detail and attempts poll every 2.5 seconds while pending/retrying | `FrontEnd/src/pages/DeliveriesPage.tsx` |
| 3 | Attempts timeline | Newest-first records with attempt number, classification, HTTP status/no-response, error, response body (including an explicitly empty body), and timestamp | `FrontEnd/src/pages/DeliveriesPage.tsx` |
| 4 | F5.3 — Manual retry | Retry is available only for failed deliveries; loading state, conflict/error banner, success callout linking to the newly created delivery; invalidates list and overview delivery queries; original record remains unchanged | `FrontEnd/src/pages/DeliveriesPage.tsx` |
| 5 | F5 styles and routes | Responsive list/detail layout, horizontal table behavior, filter tabs, timeline, and `/deliveries/:id` route replacing the F5 placeholder | `FrontEnd/src/styles.css`, `FrontEnd/src/App.tsx` |
| 6 | F5.4 — Component/helper tests | Covers URL filter and pagination requests, empty/error states, polling intervals, detail context, attempts fields/no-response, deleted endpoint, missing delivery, retry success/conflict, and retry visibility by status | `FrontEnd/src/pages/DeliveriesPage.test.tsx`, `FrontEnd/src/lib/deliveries.test.ts` |

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| TypeScript and production build | `npm run build` in `FrontEnd/` | ✅ Pass — TypeScript 0 errors; Vite 2296 modules; JS 362.22 kB (109.88 kB gzip), CSS 31.08 kB (6.78 kB gzip) |
| Component and helper tests | `npm test -- --reporter=dot` in `FrontEnd/` | ✅ Pass — 11 files, 76 tests |
| Whitespace check | `git diff --check` | ✅ Pass |
| F5 live-stack walkthrough | Owner-confirmed local run: event failed after five attempts; receiver changed to HTTP 200; retry created a new successful delivery while original remained failed | ✅ Owner confirmed; not rerun in this sandbox (Docker, PostgreSQL, and Redis unavailable) |
| Owner review | F5 presented for review | ✅ Confirmed by owner |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck + production build | From `FrontEnd/`: `npm run build` |
| Run tests | From `FrontEnd/`: `npm test` |
| Local demo | Open `http://localhost:5173/deliveries` against Compose + backend + Vite with a provisioned `whk_` key; inspect a failed delivery, retry it, then follow the new delivery |

### Notes

| Topic | Note |
|-------|------|
| Polling | Delivery lists poll at 3 seconds while a live-status tab is selected or any visible row is pending/retrying; detail and attempts stop polling once the delivery is terminal. Interval decisions have unit coverage. |
| Retry behavior | `POST /deliveries/:id/retry` creates a different delivery ID; the original detail remains failed and can be audited. A `409` is surfaced without mutating the original UI record. |
| Live demo attribution | The owner confirmed the live local retry walkthrough (five failed attempts, then HTTP 200 after retry, new successful delivery, original remains failed). This result was not independently rerun in the task sandbox, where Docker, PostgreSQL, and Redis are unavailable. |
| Next task | F5 complete; F6 — Responsive/a11y polish, docs, and final verification — complete. |

## F6 — Polish, accessibility, docs, and final verification

*Goal:* production-quality finish and documentation.

*Done when:* full frontend test suite, typecheck, and production build pass; acceptance walkthrough completed; phase reviewed.

*Status:* ✅ Complete (2026-12-20). Responsive/accessibility polish, docs, Chromium acceptance checks, all frontend verification, and phase review are complete. Browser tests used synthetic API fixtures; the backend live walkthrough cited below was confirmed by the owner locally and was not rerun here because Docker/PostgreSQL/Redis are unavailable.

### Planned work

- ✅ Responsive checks at 320, 390, 768, and 1440 px; named table regions remain internally scrollable and the page does not overflow; mobile navigation checked.
- ✅ Keyboard and focus audit: dialog tab containment/Escape restoration, keyboard-operated switch, table keyboard scrolling, visible focus, form errors, and reduced-motion handling.
- ✅ Updated existing `Docs/Details.md`, `Docs/Architecture.md`, `Docs/Phase.md`, and `Docs/todo.md` with setup, dev proxy, API base URL, verification commands, known auth/admin/CORS limitations, and phase evidence; no new markdown file added.
- ✅ Recorded phase statuses and evidence in `Docs/Phase.md` and this file.
- ⏸ Optional later: deployment notes for serving the built frontend same-origin/proxied to the API (no backend changes in this plan).

### Acceptance evidence

| Criterion | Verification performed | Result |
|-----------|------------------------|--------|
| Frontend automated tests | `npm test -- --reporter=dot` in `FrontEnd/` (Node v24.24.0) | ✅ Pass — 11 files, 76 tests |
| TypeScript | `npm run typecheck` in `FrontEnd/` | ✅ Pass |
| Production build | `npm run build` in `FrontEnd/` | ✅ Pass — Vite 2296 modules; JS 362.82 kB (109.96 kB gzip), CSS 31.14 kB (6.79 kB gzip) |
| Browser responsiveness and interaction | Chromium with synthetic API fixtures at 320, 390, 768, and 1440 px; table, dialog, keyboard, switch, reduced-motion, and Connect form checks | ✅ Pass — no document overflow; table scroll stays within regions; focus and interactions work as expected |
| Text contrast | Computed contrast audit of documented text/background pairs, including form placeholders | ✅ Pass after changing placeholder color to `var(--text-3)`; audited pairs ≥4.82:1 (placeholder on white: 5.31:1) |
| Live backend acceptance | F5 local event failure/retry walkthrough | ✅ Owner confirmed locally; not rerun in this sandbox because Docker, PostgreSQL, and Redis are unavailable |
| Whitespace check | `git diff --check` | ✅ Pass |

### Verification commands

| Step | Command |
|------|---------|
| Typecheck | From `FrontEnd/`: `npm run typecheck` |
| Production build | From `FrontEnd/`: `npm run build` |
| Run tests | From `FrontEnd/`: `npm test` |
| Local frontend | Follow setup and API proxy configuration in `Docs/Details.md` and `Docs/Architecture.md`; browser checks in this phase used synthetic API fixtures, not a real API key |
