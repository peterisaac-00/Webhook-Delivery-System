# Local Infrastructure

Docker Compose stack for the services the application needs locally:

| Service | Image | Host port | Named volume |
|---------|-------|-----------|--------------|
| PostgreSQL 16 | `postgres:16.16-alpine` | `127.0.0.1:5432` | `webhook_delivery_postgres_data` |
| Redis 7 | `redis:7.4.12-alpine` | `127.0.0.1:6379` | `webhook_delivery_redis_data` |

Both services bind to `127.0.0.1` only so the stack is not exposed on the local
network. Versions are pinned by `Docs/decisions.md` (D35).

## Start

Run from this folder so Compose picks up `Infra/.env` automatically:

```powershell
cd Infra
Copy-Item .env.example .env   # optional; defaults work without a .env file
docker compose up -d --wait
```

`--wait` returns only after both healthchecks pass. Check them at any time:

```powershell
docker compose ps
```

Expected output shows `postgres` and `redis` with status `Up ... (healthy)`.

## Stop

```powershell
docker compose down
```

Data survives because both services use named volumes. To wipe all local
infrastructure data as well:

```powershell
docker compose down -v
```

## Connection details

Defaults (override them in `Infra/.env`):

| Item | Value |
|------|-------|
| PostgreSQL host / port | `localhost` / `5432` |
| PostgreSQL database | `webhook` |
| PostgreSQL user / password | `webhook` / `webhook_dev_password` |
| Redis URL | `redis://localhost:6379` |

Integration tests (D22) connect to these real services rather than mocks.

## Healthchecks

- PostgreSQL: `pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"` every 5s,
  10 retries, 10s start period.
- Redis: `redis-cli ping` every 5s, 10 retries, 5s start period.

Redis runs with AOF persistence (`--appendonly yes`) so queued jobs survive a
container restart during local development.

## Production-like stack

`docker-compose.prod.yml` runs the production image (`BackEnd/Dockerfile`) as
separate `api` and `worker` services plus PostgreSQL, password-protected Redis,
and a one-off migration service. It is used to verify the production image
locally and as the self-hosted fallback. Copy `.env.prod.example` to `.env.prod`
(ignored by git) and follow `Docs/deployment.md` for the full runbook, the
Railway manual deploy, secrets, migrations, and the smoke test.
