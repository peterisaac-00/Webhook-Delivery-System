# Deployment — M6.3

Production deployment guide for the Webhook Delivery System. The chosen target
is **Railway** (manual dashboard deploy), with a production-like Docker Compose
stack for local verification and self-hosted fallback.

Decision record: `Docs/decisions.md` D23. Related decisions: D4/D4a (secrets),
D6 (bootstrap key), D24 (API key rotation), D30 (HTTPS endpoints), D32 (worker
concurrency), D35 (pinned versions), D36 (`PROCESS_ROLE`), D37 (npm scripts).

## Topology

```
                    HTTPS (Railway TLS proxy)
Internet ──────────────────────────────────────► api   (PROCESS_ROLE=api, public domain)
                                                   │
                                                   ├── Postgres (Railway-managed, private network)
                                                   ├── Redis    (Railway-managed, private network)
                                                   │
                                               worker (PROCESS_ROLE=worker, no domain)
                                                   │
                                                   └── HTTPS delivery to receiver endpoints
```

| Component | Railway service | Image / source | Public access |
|-----------|-----------------|----------------|---------------|
| API | `api` | `BackEnd/Dockerfile`, runtime stage, `PROCESS_ROLE=api` | Railway HTTPS domain |
| Worker | `worker` | same image, `PROCESS_ROLE=worker` | None |
| PostgreSQL | `Postgres` | Railway PostgreSQL template | Private only; TCP proxy enabled only while migrating/provisioning |
| Redis | `Redis` | Railway Redis template | Private only |

Deployment contract:

| Item | Behavior |
|------|----------|
| One image, two roles | `BackEnd/Dockerfile` builds one production image; API and worker run it with different `PROCESS_ROLE` values (D36). The runtime stage contains production dependencies only, runs as non-root `node`, and uses `node:24.23.0-alpine` (D35) |
| No HTTP health route | v1 defines no unauthenticated health route. Startup validates configuration and opens PostgreSQL/Redis before listening (M1.4, M5.4), so a TCP healthcheck on `api` is sufficient. Use the API healthcheck in the dashboard; `worker` has no listening port |
| Inbound TLS | Railway terminates TLS at its proxy; the API listens on HTTP inside the private network (D30). `ALLOW_INSECURE_HTTP` stays `false`; receiver endpoint URLs must be `https` |
| Migrations | Applied outside the runtime image with `npm run migrate` (`prisma migrate deploy`) from an operator machine against Railway Postgres `DATABASE_PUBLIC_URL`, or by the `migrate` service (`build` stage) in `Infra/docker-compose.prod.yml`. The runtime image has no Prisma CLI because it is a devDependency (D35/D37) |
| Secrets | `SECRET_ENCRYPTION_KEY` (standard base64 of exactly 32 random bytes) and `BOOTSTRAP_API_KEY` (at least 32 characters, high entropy) are Railway service variables, never committed. Both roles load the full validated configuration, so both services receive every required variable. The bootstrap key is never stored in the database (D6) |
| Data stores | PostgreSQL and Redis are reached over the Railway project private network using reference variables. No database or Redis public access is required at runtime |
| Versions | The Dockerfile pins Node 24.23.0 and Compose pins `postgres:16.16-alpine` and `redis:7.4.12-alpine` (D35). Railway-managed PostgreSQL and Redis engine versions are controlled by the Railway templates |
| Compose contract | `Infra/docker-compose.prod.yml` runs the same image plus PostgreSQL, Redis, and a one-off migration service. It is the local verification path for the production image and the self-hosted fallback |

## Prerequisites

| Requirement | Notes |
|-------------|-------|
| Railway account and project access | A project with permission to add databases and services |
| This repository connected to GitHub | Railway builds the services from GitHub; push the M6.3 artifacts before deploying |
| Local checkout with Node.js 24 | `node:24.23.0` / npm 11.21.3 match D35; any Node 24 works for the local CLI steps. Run `npm ci` in `BackEnd/` so `npm run migrate` and `npm run provision` are available |
| Outbound webhook receiver | The smoke test creates its own `https://webhook.site/<token>` receiver; the Railway worker must be able to reach `webhook.site` over HTTPS |
| Optional: Docker | Only needed to verify the production image locally with `Infra/docker-compose.prod.yml` |

## Generate secrets

Run these once from the repository root and store the results in a password
manager. Do not commit them or paste them into logs/issues.

```powershell
# SECRET_ENCRYPTION_KEY: standard base64 that decodes to exactly 32 bytes (D4)
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"

# BOOTSTRAP_API_KEY: at least 32 characters, high entropy (D6)
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

The same `SECRET_ENCRYPTION_KEY` and `BOOTSTRAP_API_KEY` values are used by
both the `api` and `worker` Railway services. Changing
`SECRET_ENCRYPTION_KEY` later invalidates existing encrypted endpoint secrets
(see [Secret rotation](#secret-rotation)).

## Railway deploy (manual runbook)

Railway's dashboard labels can change; use the described settings if the exact
menu wording differs. Configuration as code (`railway.toml` / `railway.json`)
is deprecated for new services, so this runbook configures services in the
dashboard.

### 1. Create the project, PostgreSQL, and Redis

1. In Railway, create a new empty project (for example `webhook-delivery-system`).
2. Click **+ New** (or `Ctrl/Cmd + K`) → **Database** → **PostgreSQL**. Keep the
   default service name `Postgres`; the variable references below assume that
   name.
3. Click **+ New** → **Database** → **Redis**. Keep the default service name
   `Redis`.
4. Both databases are private by default. Do not add public access to Redis.
5. On the `Postgres` service, open **Settings → Networking** and add **Public
   Access** / **TCP Proxy**. Copy the generated `DATABASE_PUBLIC_URL` value
   (find it on the Postgres **Variables** tab). This is only for operator
   commands from your machine; keep the TCP proxy disabled after migrations and
   provisioning unless you are using it. Railway bills network egress while a
   TCP proxy is active.

### 2. Apply migrations to Railway PostgreSQL

From `BackEnd/` on the operator machine:

```powershell
cd BackEnd
npm ci
$env:DATABASE_URL = "<Postgres DATABASE_PUBLIC_URL from Railway>"
npm run migrate
```

`npm run migrate` is `prisma migrate deploy` (D37): it applies the committed
migrations in `BackEnd/prisma/migrations` to the `public` schema and records
them in `_prisma_migrations`. It never resets or seeds data, and it is safe to
re-run. Keep the URL's query parameters (for example `?sslmode=require`);
Prisma accepts the public Railway connection string as provided.

### 3. Provision the first user and API key

Still from `BackEnd/`, using the same `DATABASE_PUBLIC_URL`:

```powershell
$env:DATABASE_URL = "<Postgres DATABASE_PUBLIC_URL>"
$env:BOOTSTRAP_API_KEY = "<the BOOTSTRAP_API_KEY generated earlier>"
npm run provision -- --email you@example.com --name "Deploy Owner"
```

The command prints the `user_id` and the plaintext `whk_...` API key **once**.
Store the API key immediately; the database keeps only its SHA-256 hash (D3).
Provisioning only creates new users; for another user later, either run the
command with a different email or use `POST /api/v1/api-keys` with the
`X-Bootstrap-Key` header and the existing `user_id` (D24).

### 4. Create the `api` service

1. In the project, click **+ New → GitHub Repo**, select this repository, and
   name the service `api`.
2. Open the service **Settings → Source/Build**:
   - Set **Root Directory** to `BackEnd`.
   - Confirm the builder uses **Dockerfile** (`BackEnd/Dockerfile`). The
     repository has no other Dockerfile in that directory.
3. Open **Variables** and add:

   | Variable | Value |
   |----------|-------|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (private reference; adjust the service name if you renamed Postgres) |
   | `REDIS_URL` | `${{Redis.REDIS_URL}}` (private reference; adjust if renamed) |
   | `SECRET_ENCRYPTION_KEY` | the generated 32-byte base64 key |
   | `BOOTSTRAP_API_KEY` | the generated bootstrap key (same value used by provisioning) |
   | `ALLOW_INSECURE_HTTP` | `false` (D30) |
   | `WORKER_CONCURRENCY` | `5` (D32; validated 1–50, unused by the API role but part of shared config) |
   | `PROCESS_ROLE` | `api` |
   | `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `30` (gives the M5.3 `SIGTERM` handler time to drain; Railway's default is `0`) |

   Do not set `PORT`: Railway injects it, and the app listens on it. Do not set
   `NODE_ENV`; the image sets `NODE_ENV=production`.
4. Open **Settings → Deploy**:
   - **Healthcheck**: choose **TCP** (no HTTP path). Railway performs the check
     on the injected `PORT`. The process only starts listening after config
     validation and PostgreSQL/Redis startup checks pass; a failure exits
     non-zero (M1.4, M5.4).
   - Restart policy: keep the default so a crashed process restarts.
5. Open **Settings → Networking → Public Networking** and click **Generate
   Domain**. Railway issues an HTTPS `*.up.railway.app` domain. If Railway asks
   for a target port or multiple ports are detected, select the single port the
   app listens on (by default `3000` unless Railway injected another `PORT`).
6. Wait for the deployment to become **Active** and verify the build logs show
   `Webhook delivery API listening` on the injected port.

### 5. Create the `worker` service

1. Click **+ New → GitHub Repo**, select the same repository, and name the
   service `worker`.
2. Set **Root Directory** to `BackEnd` and confirm the Dockerfile builder.
3. Add the same variables as `api`, with one change:

   | Variable | Value |
   |----------|-------|
   | `PROCESS_ROLE` | `worker` |

   Keep `DATABASE_URL`, `REDIS_URL`, `SECRET_ENCRYPTION_KEY`,
   `BOOTSTRAP_API_KEY`, `ALLOW_INSECURE_HTTP=false`, `WORKER_CONCURRENCY=5`,
   and `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`. The worker needs the master
   key to decrypt endpoint signing secrets (D4) and startup validates the whole
   configuration.
4. Do **not** generate a domain or a TCP proxy for the worker. It runs no HTTP
   server and opens no port. Leave its healthcheck unconfigured; a bad config
   or unreachable database/Redis makes the process exit non-zero and Railway
   marks the deployment crashed.
5. Wait for the deployment to become **Active** and verify the logs show
   `Webhook delivery worker started` with `worker_concurrency: 5`.

### 6. Smoke-test the public URL

Run from the repository root with the API key printed in step 3:

```powershell
node scripts/deploy-smoke.mjs `
  --base-url https://<api-public-domain> `
  --api-key whk_...
```

The script uses only Node built-ins and public HTTPS endpoints (no
`--allow-http`). It:

1. Verifies the API accepts the key with `GET /api/v1/endpoints?limit=1`.
2. Creates a temporary `https://webhook.site/<token>` receiver (`POST /token`)
   and an endpoint for a unique `deploy.smoke.<random>` event type.
3. Ingests one event whose JSON payload contains spaces so byte-exact raw
   payload preservation is observable, and asserts `delivery_count = 1`.
4. Polls `GET /api/v1/deliveries?limit=20` until the matching delivery is
   terminal, requires `success`, and checks attempt 1 returned HTTP `200` with
   classification `success`.
5. Polls the webhook.site token's recorded requests, requires `POST`,
   `Content-Type: application/json`, content equal to the sent raw payload,
   `X-Webhook-Event-Id` equal to the ingested event, a fresh
   `X-Webhook-Timestamp` (within 300 seconds), and
   `X-Webhook-Signature` equal to `HMAC-SHA256(secret, timestamp + "." + body)`
   using the one-time `signing_secret` returned on create (D4/D13/D25).
6. Soft-deletes the temporary endpoint unless `--keep` is passed.

Success prints `SMOKE TEST PASSED` and exits `0`. Options:

| Option | Purpose |
|--------|---------|
| `--base-url <url>` | Public API origin; must be `https` unless `--allow-http` is passed for local testing |
| `--api-key <key>` | User API key sent as `Authorization: Bearer ...` |
| `--receiver-url <url>` | Use an existing public HTTPS receiver instead of creating a webhook.site token |
| `--receiver-token <id>` | webhook.site token id when the receiver URL is a webhook.site URL without the token in its path; without it, the script skips receiver request verification |
| `--timeout-seconds <n>` | Delivery wait before failing (default `60`) |
| `--allow-http` | Permit plain `http` base/receiver URLs for local Compose verification only |
| `--keep` | Keep the temporary endpoint instead of soft-deleting it |

Optional broader verification: the Postman collection (`Postman/README.md`) can
be run with Newman against the public URL by supplying
`--env-var "baseUrl=https://<api-public-domain>"`, the bootstrap key, the
provisioned `userId`, and an HTTPS `endpointUrl`. Use a real HTTPS receiver
that returns a terminal non-2xx status if you want its failed-delivery/manual
retry flow to match the local expectations.

### 7. Finish and record evidence

- Optionally disable **Public Access / TCP Proxy** on Postgres again. Re-enable
  it only for the next migration/provisioning run, and copy the current
  `DATABASE_PUBLIC_URL` because it can change if the proxy is recreated.
- Record the public URL, UTC date/time, deployed commit, and smoke output in
  `Docs/todo.md` M6.3, then mark M6.3 ✅ in `Docs/todo.md` and `Docs/Phase.md`.
  M6.3 is only complete when the public URL passes end-to-end verification.

## Service variables

Railway injects some variables automatically. The application validates the
rest before opening connections (`BackEnd/src/config/env.ts`).

| Variable | api | worker | Source / notes |
|----------|-----|--------|----------------|
| `DATABASE_URL` | Yes | Yes | `${{Postgres.DATABASE_URL}}` private reference; never the public URL on Railway |
| `REDIS_URL` | Yes | Yes | `${{Redis.REDIS_URL}}` private reference; accepts `redis://` or `rediss://` |
| `SECRET_ENCRYPTION_KEY` | Yes | Yes | Standard base64 decoding to exactly 32 bytes (D4). Same value on both services |
| `BOOTSTRAP_API_KEY` | Yes | Yes | At least 32 characters (D6). Env-only, never stored. Same value on both services |
| `ALLOW_INSECURE_HTTP` | `false` | `false` | D30; only `true` for local plain-HTTP endpoints |
| `WORKER_CONCURRENCY` | `5` | `5` | D32; integer 1–50; effective on the worker role |
| `PROCESS_ROLE` | `api` | `worker` | D36; `all` is only for local single-process runs |
| `PORT` | Railway-provided | Not needed | Do not override. The API listens on the injected port (`0.0.0.0`); default `3000` when absent |
| `NODE_ENV` | Image sets `production` | Image sets `production` | Baked into the runtime stage of `BackEnd/Dockerfile` |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `30` | `30` | Optional but recommended so Railway's `SIGTERM` → `SIGKILL` window covers graceful shutdown (M5.3) |

## Local verification and self-hosted fallback (production Compose)

`Infra/docker-compose.prod.yml` runs the production image, PostgreSQL 16,
Redis 7 with a required password, a one-off `migrate` service built from the
Dockerfile `build` stage (so the Prisma CLI is available only there), and the
`api` + `worker` roles. Only the API port is published; PostgreSQL and Redis
stay on the internal Compose network. Named volumes preserve data across
restarts.

From `Infra/`:

```powershell
cd Infra
Copy-Item .env.prod.example .env.prod
# Edit .env.prod: set POSTGRES_PASSWORD, REDIS_PASSWORD,
# SECRET_ENCRYPTION_KEY, BOOTSTRAP_API_KEY. .env.prod is gitignored.
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
```

Wait until `postgres` and `redis` are healthy, `migrate` has exited `0`, and
`api` and `worker` are running. Provision a user inside the running API
container (the runtime image ships `dist/cli/provision.js`); the command reads
the service's environment:

```powershell
docker compose -f docker-compose.prod.yml --env-file .env.prod exec api `
  node dist/cli/provision.js --email owner@example.com --name "Owner"
```

Then run the smoke test against the local HTTP API (the receiver remains a
public HTTPS webhook.site URL because `ALLOW_INSECURE_HTTP=false`):

```powershell
# from the repository root
node scripts/deploy-smoke.mjs `
  --base-url http://localhost:3000 `
  --api-key whk_... `
  --allow-http
```

Stop the stack, keeping data: `docker compose -f docker-compose.prod.yml --env-file .env.prod down`.
Wipe the production-compose volumes as well:
`... down -v` (never do this on a stack holding data you need).

Self-hosted notes:

- Put a TLS-terminating reverse proxy in front of the published API port for a
  public deployment (D30). Keep `ALLOW_INSECURE_HTTP=false`.
- To apply later migrations without restarting the stack:
  `docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm migrate`.
- Change `API_PORT` in `.env.prod` if port `3000` is already in use.
- Docker resource limits are deferred in v1 (D33).

## Repeatable operations

### Applying new migrations

Migrations are forward-only and are applied before deploying app code that
depends on them. v1 has no down migrations.

On Railway:

1. Enable Postgres **Public Access / TCP Proxy** and copy the current
   `DATABASE_PUBLIC_URL`.
2. From `BackEnd/` with the deployment's `DATABASE_PUBLIC_URL`:
   `$env:DATABASE_URL="<url>"; npm run migrate`.
3. Deploy the matching commit to `api` and `worker` (Railway redeploys
   automatically on push, or use the service's **Redeploy** action).
4. Disable the TCP proxy again if it is not needed.

On the Compose fallback: `docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm migrate`
before starting or redeploying the updated `api`/`worker` images.

### Secret rotation

| Secret | Procedure |
|--------|-----------|
| `BOOTSTRAP_API_KEY` | Generate a new value, update the `BOOTSTRAP_API_KEY` variable on both `api` and `worker`, redeploy both. The old key stops working immediately because it is env-only (D6). |
| User API keys | Create a new key with `POST /api/v1/api-keys` (`X-Bootstrap-Key`, target `user_id`), switch clients, then revoke the old key with `DELETE /api/v1/api-keys/:id`; deletion takes effect immediately (D24). |
| Endpoint signing secrets | Rotate through `POST /api/v1/endpoints/:id/rotate-secret`; the new `whsec_...` secret is returned once and immediately replaces the old one, so update the receiver before the next delivery attempt (D4). |
| `SECRET_ENCRYPTION_KEY` | D4a offline re-encryption only. v1 has no runtime rotation route and ships no re-encryption CLI; **do not simply replace the variable** or existing endpoint ciphertexts become undecryptable. Stop `api` and `worker`, re-encrypt every endpoint secret from the old key to the new key and increment `secret_key_version` with an offline maintenance tool, update the variable on both services, restart with the new key, and verify decrypted deliveries before discarding the old key. Treat the key as immutable for the deployment lifetime unless this procedure is carried out. |

### Rollback

| Failure | Action |
|---------|--------|
| Bad application release, schema unchanged | Railway: open the service **Deployments** tab, choose the previous **Active** deployment and **Rollback** (or **Redeploy**). Repeat for both `api` and `worker` so the roles stay on one build. Compose fallback: check out the previous commit and rebuild/recreate `api` and `worker`. |
| Applied migration is incompatible with older code | Rollback cannot reverse migrations. Deploy a forward fix or restore the database from a backup/snapshot. v1 provides no down migrations; review migration compatibility before shipping. |
| Crash loop after variable change | Check deploy logs for `Invalid environment configuration` or `Startup failed` (Pino JSON; values are redacted). Restore the last known-good variables and redeploy. |
| Worker not consuming deliveries | Ensure `worker` is Active, uses the same `REDIS_URL` as `api`, and has `PROCESS_ROLE=worker`. Inspect delivery status/attempts; the 60-second sweeper re-enqueues `pending`/`retrying` deliveries whose queue job is missing or terminal once Redis is healthy (D15/M2.4). |

### Monitoring and limits

- Railway captures container stdout/stderr; the app emits one Pino JSON line
  per request/job with request, event, delivery, and attempt IDs, redacting
  credentials, signing secrets, and payloads (D19). Payload debugging has no
  opt-in flag in v1.
- Rate limits, alerting/monitoring, and retention jobs are deferred in v1
  (D20, D33). Structured logs and the delivery/attempt APIs are the operational
  signal.
- Only the API has a public domain; worker and databases stay on the private
  network. Restrict who can open the Railway project because the
  `SECRET_ENCRYPTION_KEY` and `BOOTSTRAP_API_KEY` variables are visible to
  project members.

## Troubleshooting

| Symptom | Likely cause / fix |
|---------|--------------------|
| Build fails during `npm ci` | `package-lock.json` is out of sync with `package.json`; run `npm ci` locally and commit the lockfile. |
| Build fails during `npm run build` / `prisma generate` | The Dockerfile sets a placeholder `DATABASE_URL` for generation only; a real failure is usually a TypeScript or Prisma schema error shown in the build log. |
| Deploy fails immediately with `Invalid environment configuration` | A required variable is missing or malformed: `SECRET_ENCRYPTION_KEY` must be standard base64 of 32 bytes, `BOOTSTRAP_API_KEY` ≥ 32 chars, `DATABASE_URL` `postgres(ql)://`, `REDIS_URL` `redis(s)://`, `WORKER_CONCURRENCY` 1–50, `PROCESS_ROLE` one of `api`/`worker`/`all`. Add the missing value to both services. |
| API deployment stuck / TCP healthcheck fails | Check deploy logs for database/Redis connection errors (startup exits non-zero before listening). Confirm `DATABASE_URL`/`REDIS_URL` use private Railway references, and that `PORT` was not overridden with a conflicting value. |
| Public domain returns 502 / no response | Confirm the API deployment is **Active**, a domain exists on the `api` service only, and the domain target port matches the port from the API startup log (`Webhook delivery API listening`). |
| `prisma migrate deploy` cannot connect (`P1001`) | Use `DATABASE_PUBLIC_URL` from the Postgres **Variables** tab with **Public Access / TCP Proxy** enabled; private URLs only work inside Railway. Re-copy the URL if the proxy was recreated. |
| Tables missing (`P2021` / relation does not exist) | Migrations were not applied to the Railway database; run `npm run migrate` with `DATABASE_PUBLIC_URL`. |
| `provision` says user already exists | Provisioning creates users only. Use a new email, or create an API key for the existing `user_id` with `POST /api/v1/api-keys` and `X-Bootstrap-Key`. |
| Smoke times out waiting for delivery | The worker is not running or points at a different Redis. Check `worker` logs for `Webhook delivery worker started` and `Delivery claimed`/`Delivery succeeded`. A delivery that is `pending`/`retrying` with attempts visible means the worker ran but the receiver failed; inspect `GET /api/v1/deliveries/:id/attempts`. |
| Smoke fails on receiver delivery | Confirm the receiver URL is public HTTPS and resolves only to public IPs (SSRF blocks loopback/private/link-local). `ALLOW_INSECURE_HTTP=false` rejects plain `http://` endpoint URLs (D30). |
| `webhook.site` request list returned HTTP ... | The smoke script's receiver token creation/list call failed; check outbound HTTPS access from the operator machine and retry. |

## M6.3 evidence checklist

Fill this in after the manual Railway deploy; copy the result into
`Docs/todo.md` M6.3 and then mark the milestone complete in `Docs/todo.md` and
`Docs/Phase.md`.

| Evidence | Value |
|----------|-------|
| Public API URL | `<https://webhook-delivery-system-production-1685a583.up.railway.app>` |
| Deployed commit | `d8b0f50421513d194d070231e47588f229ca3c8f` |
| Deploy date (UTC) | `2026-12-20` |
| Services active | `Webhook-Delivery-System` API, `exquisite-empathy` worker, `Postgres`, `Redis` |
| Migrations applied | `npm run migrate` against Railway `DATABASE_PUBLIC_URL`: `No pending migrations to apply` |
| First user provisioned | `pishak058@gmail.com`; `user_id`: `487ddf6e-2f85-4c7e-869a-7e7451ce4fe2`; plaintext key stored outside repo |
| Smoke test output | Live Railway run → `SMOKE TEST PASSED`; HTTP 200 attempt 1, byte-exact JSON, valid HMAC, endpoint cleanup |
| Postgres TCP proxy | Used for migration/provisioning; disable after verification if it is no longer needed |
| Notes | No application code changed; Railway-injected API port was `8080`; smoke receiver was `https://webhook.site/1ebe48c1-af74-4753-a0c3-9de126a366c0` and the temporary endpoint was soft-deleted after the successful run |
