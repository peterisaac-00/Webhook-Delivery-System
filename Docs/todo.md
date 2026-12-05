# Project Todo

## Current milestone: M1 — Functional Skeleton

| Milestone | Task | Status | Completed on |
|-----------|------|--------|--------------|
| M1 | M1.1 — Local infrastructure | ✅ Done | 2026-12-05 |
| M1 | M1.2 — Schema and migration | ✅ Done | 2026-12-05 |
| M1 | M1.3 — Provisioning | ⬜ Next | — |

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
