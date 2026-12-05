# Project Todo

## Current milestone: M1 — Functional Skeleton

| Milestone | Task | Status | Completed on |
|-----------|------|--------|--------------|
| M1 | M1.1 — Local infrastructure | ✅ Done | 2026-12-05 |
| M1 | M1.2 — Schema and migration | ⬜ Next | — |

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
| Next task | M1.2 — Prisma schema and initial migration. |
