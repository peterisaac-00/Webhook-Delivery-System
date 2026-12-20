# Webhook Delivery System

A backend-only webhook delivery service. It accepts authenticated events, fans each event out to the active endpoints subscribed to its event type, delivers signed HTTP requests through a Redis-backed BullMQ worker, retries transient failures with bounded backoff, and keeps every delivery attempt as an auditable database record.

**v1 status (2026-12-20):** M6.1 tests, M6.2 load test, M6.4 README, and M6.5 acceptance audit are complete. M6.3 production artifacts and the deployment runbook are ready, but the public Railway deployment and smoke test are pending manual execution. See [Project status](#project-status) and [Docs/acceptance-audit.md](Docs/acceptance-audit.md) for the honest gaps.

## Demo and key links

| Entry point | Link / status |
|-------------|---------------|
| **Live public API** | **Pending M6.3 manual deploy.** No public URL is claimed until `node scripts/deploy-smoke.mjs` prints `SMOKE TEST PASSED` and is recorded. Runbook and evidence checklist: [Docs/deployment.md](Docs/deployment.md) |
| **Run the end-to-end demo now** | From `BackEnd/` after local setup: `npm run demo -- --url https://webhook.site/<your-token>` (see [Quick start](#quick-start)) |
| **API walkthrough** | [Postman/README.md](Postman/README.md) — 16 documented routes, 6 folders, 81 requests; verified locally with Newman at 135 assertions, 0 failures |
| **Load test results** | [Docs/load-test-report.md](Docs/load-test-report.md) and [LoadTests/README.md](LoadTests/README.md) |
| **Operations runbook** | [Docs/deployment.md](Docs/deployment.md) — Railway deploy, migrations, provisioning, smoke test, rotation, rollback, troubleshooting |

## Contents

- [Architecture](#architecture)
- [Data model and API contract](#data-model-and-api-contract)
- [Quick start](#quick-start)
- [Testing and verification](#testing-and-verification)
- [Trade-offs and design decisions](#trade-offs-and-design-decisions)
- [Operations and deployment runbook](#operations-and-deployment-runbook)
- [Load test results](#load-test-results)
- [Scope and deferred work](#scope-and-deferred-work)
- [Repository layout and documentation](#repository-layout-and-documentation)
- [Project status](#project-status)

## Architecture

```mermaid
flowchart LR
    Producer["Producer / API client"] -->|POST /api/v1/events| API["API role<br/>Express + Zod"]
    Admin["Admin client"] -->|X-Bootstrap-Key| API
    API -->|"Commit event, raw payload, and pending deliveries"| DB["PostgreSQL 16<br/>source of truth"]
    API -->|"Enqueue one job per delivery<br/>jobId = delivery.id"| Queue["Redis 7 + BullMQ<br/>delay scheduler"]
    API -.->|"Owner-scoped reads and manual retry"| DB
    Queue -->|Delayed jobs| Worker["Worker role<br/>concurrency 5 by default"]
    Worker -->|"Atomic claim, 30 s lease,<br/>attempt and status transaction"| DB
    Worker -->|"Signed HTTPS POST<br/>10 s timeout, no redirects"| Receiver["Receiver endpoint"]
    Sweeper["Sweeper in worker role<br/>every 60 s"] -->|"Find stale deliveries<br/>without a live job"| DB
    Sweeper -->|"Re-enqueue same jobId<br/>preserving next_attempt_at"| Queue
```

The same compiled entrypoint (`BackEnd/dist/main.js`) runs any role. `PROCESS_ROLE=all` starts the API, worker, and sweeper in one process for local development; `PROCESS_ROLE=api` and `PROCESS_ROLE=worker` run separate production services from one image (D36).

### End-to-end delivery flow

1. **Ingest.** `POST /api/v1/events` authenticates a user API key, validates the JSON request (maximum 1 MiB), and commits the event with both a JSONB `payload` and the byte-exact `raw_payload`. In the same database transaction it creates one `pending` delivery for each active, non-deleted endpoint owned by that user whose `event_types` contains the event type. No matching endpoint means `202` with `delivery_count: 0`.
2. **Enqueue.** After the database commit, one BullMQ job per delivery is added with `jobId = delivery.id`. If Redis enqueue fails, ingestion still returns `202`; the committed delivery rows are recovered by the sweeper after Redis returns.
3. **Claim and send.** A worker atomically claims the delivery in PostgreSQL (30-second claim lease), re-validates the endpoint URL against SSRF rules, resolves all A/AAAA records, and connects only to a validated IP while preserving the original hostname for HTTP `Host` and TLS SNI. It sends `POST` with `Content-Type: application/json`, the exact raw payload, and the three `X-Webhook-*` headers. The 10-second deadline covers DNS, connect, TLS, upload, and reading the response body (capped at 4,096 bytes). Redirects are never followed.
4. **Record.** The result transaction verifies the claim token, assigns the next `attempt_number`, inserts the attempt row, and updates `attempt_count` and status in one commit. `2xx` is `success`; a retryable failure with attempts left becomes `retrying` and BullMQ delays the same job; a terminal result or fifth failed attempt becomes `failed`. A crash after commit is recoverable from the database.
5. **Recover and retry manually.** The sweeper runs every 60 seconds in the worker role and re-enqueues stale `pending`/`retrying` deliveries whose queue job is missing or terminal. `failed` is the Dead Letter Queue; `POST /api/v1/deliveries/:id/retry` creates a new delivery row for the same event/endpoint with a fresh five-attempt cycle and leaves the original failed row for audit.

### Components

| Component | Responsibility |
|-----------|----------------|
| API process | Authentication, strict Zod validation, owner-scoped CRUD/reads, event fan-out, endpoint secret encryption, post-commit enqueue |
| Worker process | BullMQ consumption, atomic delivery claim, SSRF validation and pinned-IP HTTP delivery, HMAC signing, attempt/status commits, delayed retries, 60-second sweeper |
| PostgreSQL 16 | Source of truth for users, API keys, endpoints, events, deliveries, and attempts; transactional claim and result state machine |
| Redis 7 + BullMQ | Delayed job scheduler and queue; best-effort transport with local AOF persistence, never the audit source of truth |
| Receiver | Verifies the signature and timestamp, returns an HTTP status, and deduplicates repeated deliveries by the persistent event UUID |

### Delivery request contract

Every outbound delivery is a `POST` with `Content-Type: application/json` and the stored raw body, plus:

| Header | Value |
|--------|-------|
| `X-Webhook-Event-Id` | Persistent event UUID; use it as the receiver's deduplication key |
| `X-Webhook-Timestamp` | Unix timestamp in seconds used in the signature |
| `X-Webhook-Signature` | Lowercase hex `HMAC-SHA256(secret, timestamp + "." + rawBody)` |

The HMAC key is the UTF-8 bytes of the complete endpoint signing secret, **including the `whsec_` prefix**. Receivers should verify in constant time and reject timestamps outside the documented 300-second tolerance. The repository's verifier can be run with `npm run verify-webhook -- --self-test` (see [Testing and verification](#testing-and-verification)).

## Data model and API contract

| Table | Purpose and important rules |
|-------|----------------------------|
| `users` | Provisioned out of band in v1; unique email, optional name |
| `api_keys` | `whk_<base64url(32 random bytes)>` user keys stored as SHA-256 hash plus prefix and last four characters; returned once |
| `endpoints` | Owner-scoped public HTTPS URL, `is_active`, subscribed `event_types`, soft delete, AES-256-GCM encrypted signing secret and `secret_key_version` |
| `events` | Owner, type (1–100 chars, case-sensitive), JSONB `payload` for queries, `raw_payload` for byte-exact signing, UUID ID |
| `deliveries` | Event/endpoint pair, status, `attempt_count` (0–5), atomic claim token/expiry, `next_attempt_at`; manual retries create additional rows |
| `delivery_attempts` | Unique `(delivery_id, attempt_number)`, status code, capped response body, error/error code, classification (`success`, `retryable`, `terminal`) |

Delivery statuses are `pending`, `retrying`, `success`, and `failed`. Lists use offset pagination with `limit` (default 20, max 100) and `offset >= 0`, ordered by `created_at DESC, id DESC`, and return `{ "data": [...], "pagination": { "limit", "offset", "total" } }`.

### API routes

All routes are under `/api/v1`. User routes require `Authorization: Bearer <user-api-key>`; admin routes require `X-Bootstrap-Key: <bootstrap-key>` and reject user keys. Missing/invalid credentials return `401`, the wrong valid credential type returns `403`, and resources owned by another user return `404`.

| Method and path | Auth | Success | Notes |
|-----------------|------|---------|-------|
| `POST /api-keys` | Bootstrap | `201` | Body `{ "user_id": "<uuid>" }`; plaintext `whk_...` key returned once |
| `GET /api-keys` | Bootstrap | `200` | Metadata only: `id`, `user_id`, `prefix`, `last_four`, `created_at` |
| `DELETE /api-keys/:id` | Bootstrap | `204` | Hard delete; old key stops working immediately |
| `POST /endpoints` | User | `201` | Body includes `url`, optional `is_active` (default `true`) and `event_types` (default `[]`); returns `signing_secret` once |
| `GET /endpoints` | User | `200` | Owner-scoped, excludes soft-deleted endpoints and secrets |
| `GET /endpoints/:id` | User | `200` | Never returns the signing secret |
| `PATCH /endpoints/:id` | User | `200` | Re-validates transport/SSRF against the effective URL; never accepts or returns secret fields |
| `DELETE /endpoints/:id` | User | `204` | Soft delete (`deleted_at`, `is_active=false`); delivery history retained |
| `POST /endpoints/:id/rotate-secret` | User | `200` | Returns the new `signing_secret` once; immediately replaces the old secret |
| `POST /events` | User | `202` | Body `{ "type": "...", "payload": object \| array }`; returns `{ event_id, delivery_count }` |
| `GET /events` | User | `200` | Owner-scoped paginated list |
| `GET /events/:id` | User | `200` | Owner-scoped detail |
| `GET /deliveries` | User | `200` | Owner-scoped list; supports delivery filters such as `status` |
| `GET /deliveries/:id` | User | `200` | Current status, `attempt_count`, timestamps |
| `GET /deliveries/:id/attempts` | User | `200` | Attempt history with status code, response, error, classification, attempt number |
| `POST /deliveries/:id/retry` | User | `201` | Only `failed` deliveries; returns `{ delivery_id }` for the new delivery row |

Errors use one envelope and never include stack traces or internal details:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request validation failed",
    "details": { "issues": [] }
  }
}
```

Canonical codes: `validation_error` (400), `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `payload_too_large` (413), `unsupported_media_type` (415), `ssrf_blocked` (400), `internal_error` (500).

## Quick start

### Prerequisites

- Node.js 24 (`>=24 <25`; the Docker image pins 24.23.0 per D35)
- npm (lockfile committed; use `npm ci`)
- Docker Engine with Docker Compose (PostgreSQL 16.16 and Redis 7.4.12 come from [Infra/docker-compose.yml](Infra/docker-compose.yml))
- For the demo and real deliveries: a public HTTPS receiver that returns `2xx` and is not on a private, loopback, link-local, or unspecified address (for example a [webhook.site](https://webhook.site) URL)
- Optional: Docker for the k6 image, Node/npx for Newman, `curl`

### 1. Start PostgreSQL and Redis

From the repository root:

```powershell
docker compose -f Infra/docker-compose.yml up -d --wait
```

`--wait` returns after both healthchecks pass. To stop later: `docker compose -f Infra/docker-compose.yml down` (add `-v` only if you want to erase local data).

### 2. Install and configure the backend

```powershell
cd BackEnd
npm ci
Copy-Item .env.example .env
```

On macOS/Linux, use `cp .env.example .env` instead of `Copy-Item`. The default `DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL`, and `TEST_REDIS_URL` match the Compose stack. Generate the two required secrets:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Put the first value in `SECRET_ENCRYPTION_KEY` (standard base64 that decodes to exactly 32 bytes) and the second in `BOOTSTRAP_API_KEY` (at least 32 characters) in `BackEnd/.env`. Keep `ALLOW_INSECURE_HTTP=false` for HTTPS receivers; `PROCESS_ROLE=all` and `WORKER_CONCURRENCY=5` are the useful local defaults. Never commit `.env`.

### 3. Apply migrations

```powershell
npm run migrate
```

### 4. Run the end-to-end demo

Still from `BackEnd/`:

```powershell
npm run demo -- --url https://webhook.site/<your-token>
```

The demo starts its own API and worker, provisions a throwaway user, creates an endpoint through the API, ingests a `demo.created` event, and prints the worker's recorded attempt. It exits non-zero unless the delivery succeeds (`2xx`); confirm the request arrived in the receiver's dashboard (for webhook.site, open the token's request list). Any public HTTPS receiver that returns `2xx` works in place of webhook.site.

> SSRF note: v1 blocks loopback, private, link-local, and unspecified destinations in production, so a local `http://127.0.0.1` receiver is not a valid demo target. SSRF is only relaxed through dependency injection in tests and the load-test harness, never by an environment variable. `ALLOW_INSECURE_HTTP=true` only permits plain `http` URLs to otherwise-allowed public hosts and is for local testing only.

### 5. Run the API and worker and call it

With PostgreSQL and Redis running, from `BackEnd/`:

```powershell
# Terminal A: create a user and copy the printed whk_... key now (shown once)
# Use a new email each time; provisioning only creates new users.
npm run provision -- --email you@example.com --name "Demo Owner"

# Terminal B: API + worker + sweeper in one process on http://localhost:3000
npm run dev
```

For the compiled production-style entrypoint instead of watch mode: `npm run build` then `npm start`.

Then from another PowerShell terminal (replace the key and receiver URL):

```powershell
$apiKey = "whk_..."
$headers = @{ Authorization = "Bearer $apiKey" }

# Create an endpoint. signing_secret is returned ONLY in this response (and on rotate-secret).
$created = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/v1/endpoints" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"url":"https://webhook.site/<your-token>","event_types":["order.created"]}'
$created | ConvertTo-Json -Depth 5

# Ingest an event; expect 202 with event_id and delivery_count = 1.
$ingested = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/v1/events" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"type":"order.created","payload":{"order_id":"ord_1001","total":42.5}}'
$ingested | ConvertTo-Json

# Inspect the delivery and its attempts.
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/deliveries?limit=5" -Headers $headers |
  ConvertTo-Json -Depth 8
```

Use the `endpoint_id` and `delivery_id` from the responses to inspect `GET /api/v1/deliveries/:id/attempts` or to retry a `failed` delivery with `POST /api/v1/deliveries/:id/retry`. For a full route walkthrough, run the Postman collection described in [Postman/README.md](Postman/README.md).

## Testing and verification

All tests run against real PostgreSQL and Redis from Compose (no database mocks, D22). The suite recreates its dedicated `webhook_test` schema and uses Redis database index 15, separate from development data.

```powershell
# From the repository root: dependencies must be running
docker compose -f Infra/docker-compose.yml up -d --wait

# From BackEnd/
npm ci
npm test        # Vitest: all unit, integration, API, retry, failure, security, and hardening tests
npm run build   # prisma generate && tsc
```

M6.1 recorded **43 test files / 546 tests** passing with `npm test`; the suite includes the end-to-end acceptance scenarios in `BackEnd/tests/acceptance/acceptance-scenarios.test.ts`. M6.5 re-ran the full suite on 2026-12-20 and confirmed **43 files / 546 tests** pass against the local Compose PostgreSQL and Redis stack; the criterion-by-criterion audit is [Docs/acceptance-audit.md](Docs/acceptance-audit.md).

| Goal | Command | Reference |
|------|---------|-----------|
| Run every test | `npm test` (from `BackEnd/`) | [Docs/todo.md](Docs/todo.md) M6.1 |
| Type-check / build | `npm run build` (from `BackEnd/`) | D37 |
| Verify signature verifier itself | `npm run verify-webhook -- --self-test` (from `BackEnd/`) | D37 |
| Verify a captured request | `npm run verify-webhook -- --secret-file <path> --timestamp <unix-seconds> --signature <hex> --body-file <path>` (from `BackEnd/`) | [Docs/decisions.md](Docs/decisions.md) D13 |
| Run the Postman/Newman API flow | See [Postman/README.md](Postman/README.md) | 81 requests, 135 assertions |
| Run k6 load test | See [LoadTests/README.md](LoadTests/README.md) and [Docs/load-test-report.md](Docs/load-test-report.md) | D21 (no thresholds) |
| Smoke-test a deployed API | `node scripts/deploy-smoke.mjs --base-url https://<domain> --api-key whk_...` | [Docs/deployment.md](Docs/deployment.md) |
| Check smoke script options | `node scripts/deploy-smoke.mjs --help` | `--allow-http` is local-only |

## Trade-offs and design decisions

The full decision record is [Docs/decisions.md](Docs/decisions.md). The choices below define the system's behavior and its limits.

### At-least-once delivery, not exactly-once

- **Decision:** The system guarantees at-least-once attempts rather than exactly-once delivery. PostgreSQL is the source of truth. A worker must win an atomic claim with a fresh 30-second lease before sending, and a result transaction only commits if its claim token still matches. Concurrent workers and duplicate BullMQ jobs therefore cannot execute the same delivery at the same time while a claim is live.
- **Why:** Networks fail ambiguously: a receiver may process a request after the worker times out or crashes, so no retry mechanism can prove exactly-once side effects. Keeping durable state in PostgreSQL and making the receiver deduplicate by `X-Webhook-Event-Id` is simpler and honest.
- **Cost / mitigation:** A worker crash after sending but before committing the result, or after the lease expires, can cause a duplicate request. Every event has a stable UUID sent in `X-Webhook-Event-Id`, giving receivers a reliable deduplication key. Attempt numbers are assigned from the database in the result transaction, so they remain unique and contiguous from 1.

### HMAC-SHA256 signatures bound to raw bytes and time

- **Decision:** Each endpoint has a server-generated secret `whsec_<base64url(32 random bytes)>`, encrypted at rest with AES-256-GCM. The API returns the plaintext only once on create or rotation and never returns it from reads/PATCH. The worker decrypts it only at delivery time and signs `timestamp + "." + rawBody` with HMAC-SHA256, sending lowercase hex in `X-Webhook-Signature` along with `X-Webhook-Timestamp`. Events store `raw_payload` separately from JSONB so JSON serialization changes cannot break byte-exact verification.
- **Why:** HMAC authenticates the sender and detects tampering without sending the secret; including a Unix timestamp limits replay to the receiver's tolerance window (documented as 300 seconds). A per-endpoint secret means one compromised receiver secret does not expose other endpoints.
- **Cost / mitigation:** Receivers must use the complete secret including the `whsec_` prefix, verify in constant time, check timestamp freshness, and deduplicate by event ID. Rotation immediately replaces the old secret in v1, with no dual-secret overlap window, so update the receiver before the next delivery attempt. `SECRET_ENCRYPTION_KEY` is a single environment secret; rotating it requires the offline D4a re-encryption procedure, not a variable swap.

### Bounded exponential backoff with full jitter

- **Decision:** Each delivery gets at most five attempts (attempts 1–5). After a failed attempt, the retry delay is chosen uniformly between zero and the base delay: 1 s after attempt 1, 2 s after attempt 2, 4 s after attempt 3, and 8 s after attempt 4. Each request has a hard 10-second timeout, and the worst-case elapsed time from first send to exhaustion is about 65 seconds. `2xx` succeeds; `408`, `425`, `429`, `5xx`, network errors, and timeouts are retryable; other `4xx` and all `3xx` responses (redirects are not followed) are terminal. Classification lives in one classifier.
- **Why:** Exponential backoff avoids hammering a struggling receiver while allowing quick recovery from a brief outage. Full jitter spreads retries from many deliveries to reduce synchronized bursts. BullMQ stores the delayed job so request handling stays non-blocking. Keeping one job per delivery (`jobId = delivery.id`) avoids duplicate queue entries.
- **Cost / mitigation:** Retries are capped, so a prolonged outage ends in `failed`, not an infinite retry loop. `failed` is the DLQ and remains inspectable with its full attempt history; operators can resend with `POST /api/v1/deliveries/:id/retry`, which creates a new delivery row with a fresh five-attempt cycle and leaves the original audit trail intact. There is no wall-clock deadline beyond the attempt limit and per-request timeout.

### Sweeper instead of a transactional outbox

- **Decision:** Event/delivery rows commit first, then the API attempts to enqueue BullMQ jobs. If enqueue fails, ingestion still returns `202` (and manual retry still returns `201`). A sweeper in the worker role runs every 60 seconds, selects `pending`/`retrying` deliveries with `attempt_count < 5` whose `updated_at` is older than 60 seconds and whose claim is not live, and re-enqueues those whose BullMQ job is missing or terminal. Jobs in `waiting`, `delayed`, `active`, `prioritized`, or `waiting-children` count as existing; terminal job records are removed before re-adding. Re-enqueueing uses the same `jobId` and preserves any future `next_attempt_at` as the job delay.
- **Why:** A transactional outbox (an outbox table plus a relay) would add another table, publisher, and cleanup path. The sweeper covers the same failure mode—Redis unavailable at enqueue time, a lost or terminal job—with less code, and the database already holds the truth needed to recover. Duplicate enqueue attempts collapse under the deterministic `jobId`, and the atomic claim protects execution. This is an explicit v1 trade-off; a transactional outbox is deferred to post-v1.
- **Cost / mitigation:** Recovery is eventual within the sweeper cadence and 60-second staleness threshold, not instantaneous. A duplicate job that reaches a worker either loses the atomic claim or is moved to `next_attempt_at`, so concurrent execution is prevented while a claim is live. A crash can still produce an at-least-once duplicate after lease expiry, which the receiver handles by event ID. Starting with `PROCESS_ROLE=api` does not run a sweeper; production must run the `worker` role.

### Other security choices

- **SSRF without DNS rebinding:** Endpoint URLs are validated on create/update and again immediately before every delivery. Every A/AAAA answer is checked against the v1 blocked ranges (loopback, private, link-local, unspecified); any blocked answer rejects the whole endpoint (fail closed). The worker pins the connection to the validated addresses with a custom lookup while preserving hostname for `Host`/SNI and default TLS certificate verification. Redirects are not followed, so a redirect cannot re-enter a blocked target. IPv4-mapped/compatible IPv6 forms are normalized and blocked when they embed blocked IPv4 ranges; zone IDs are rejected.
- **Recognized limits:** Rate limiting, alerting/monitoring, retention, and audit logging are deferred in v1 (D20/D33). Structured Pino JSON logs trace requests and jobs with identifiers while redacting credentials, secrets, payloads, and response bodies (D19).

## Operations and deployment runbook

The complete production guide is [Docs/deployment.md](Docs/deployment.md). Summary:

### Production topology (Railway)

```text
Internet --HTTPS--> Railway TLS proxy --> api service (PROCESS_ROLE=api, public domain)
                                           |-- PostgreSQL (private Railway service)
                                           |-- Redis (private Railway service)
worker service (PROCESS_ROLE=worker, no domain)
   |-- PostgreSQL / Redis over private network
   '-- HTTPS POST to public receiver endpoints
```

- Both services build from [BackEnd/Dockerfile](BackEnd/Dockerfile) with root directory `BackEnd`: Node 24.23.0 Alpine, production dependencies only, non-root `node` user, `node dist/main.js`.
- The `api` service gets a Railway HTTPS domain and a TCP healthcheck on Railway's injected `PORT`. There is no unauthenticated health route in v1; startup validates config and pings PostgreSQL and Redis before listening. The `worker` has no port and no healthcheck.
- `SECRET_ENCRYPTION_KEY` and `BOOTSTRAP_API_KEY` must be set identically on both services. Never commit them. `ALLOW_INSECURE_HTTP=false` in production (D30).
- Migrations and first-user provisioning run from an operator machine against the Postgres public TCP proxy (`DATABASE_PUBLIC_URL`), because the runtime image intentionally omits the Prisma CLI:
  `npm run migrate` and `npm run provision -- --email <email> --name "<name>"` from `BackEnd/`.
- Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` so Railway gives the M5.3 graceful shutdown time to drain in-flight HTTP requests and jobs on `SIGTERM`.

The same production-like stack is available locally/self-hosted via [Infra/docker-compose.prod.yml](Infra/docker-compose.prod.yml) (production image as `api` and `worker`, PostgreSQL, password-protected Redis, one-off `migrate` service, covered in [Docs/deployment.md](Docs/deployment.md)).

### Deploy verification and repeatable operations

| Task | Procedure |
|------|-----------|
| Apply migrations (Railway) | Enable Postgres public TCP proxy, then from `BackEnd/`: `$env:DATABASE_URL="<DATABASE_PUBLIC_URL>"; npm run migrate`; disable proxy when done |
| Provision first user | `$env:DATABASE_URL="<DATABASE_PUBLIC_URL>"; $env:BOOTSTRAP_API_KEY="<key>"; npm run provision -- --email owner@example.com --name "Owner"`; copy the `whk_...` key once |
| Smoke-test public API | `node scripts/deploy-smoke.mjs --base-url https://<api-domain> --api-key whk_...`; requires `SMOKE TEST PASSED` and exit `0` |
| Local production Compose | `cd Infra; Copy-Item .env.prod.example .env.prod`; fill all values; `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build`; provision inside `api` with `node dist/cli/provision.js`; run the smoke script with `--allow-http` against `http://localhost:3000` |
| Rollback | Railway dashboard: roll back both `api` and `worker` to the previous Active deployment. Migrations are forward-only; rollback does not reverse them—ship a forward fix or restore a backup for an incompatible schema change |
| Logs / observability | Pino JSON on stdout/stderr with request, event, delivery, attempt, and job IDs; secrets, credentials, payloads, and response bodies redacted; no alerting/metrics stack in v1 |

### Secret rotation and failure behavior

| Secret / event | Behavior |
|----------------|----------|
| `BOOTSTRAP_API_KEY` | Env-only; generate a new value, update both services, redeploy. Old key stops working immediately |
| User API keys | Create a new key via `POST /api/v1/api-keys` with `X-Bootstrap-Key` and target `user_id`, switch clients, then delete the old key with `DELETE /api/v1/api-keys/:id`; revocation is immediate |
| Endpoint signing secret | `POST /api/v1/endpoints/:id/rotate-secret` returns the new secret once and immediately replaces the old one; update the receiver before the next delivery |
| `SECRET_ENCRYPTION_KEY` | Do **not** simply replace the env variable: existing ciphertext becomes undecryptable. Follow the offline D4a procedure (stop API/worker, re-encrypt stored secrets, increment `secret_key_version`, then restart with the new key); no runtime rotation route exists in v1 |
| Bad config / PostgreSQL outage at startup | Process exits non-zero before listening or consuming jobs; Railway marks the deployment failed. API database-backed routes return `500 internal_error` while PostgreSQL is down and recover without restart when it returns |
| Redis outage | Ingestion/manual retry still commit and return `202`/`201`; queued delivery stays `pending`/`retrying` and BullMQ reconnects. The 60-second sweeper re-enqueues stale work after Redis returns |
| Graceful shutdown | `SIGTERM` stops accepting HTTP and fetching jobs, drains in-flight requests/active jobs, then closes queue/Redis/Prisma. Combined with the sweeper, a restart loses no committed delivery |

## Load test results

Measured on 2026-12-19 with the committed k6 scenario in [LoadTests/k6/ingestion.js](LoadTests/k6/ingestion.js) against the real API, worker, PostgreSQL, and Redis, with a loopback receiver in the harness. Full environment, definitions, and caveats: [Docs/load-test-report.md](Docs/load-test-report.md). These numbers describe one Windows 11 / Ryzen 7 5800U / Docker Desktop host; they are **not an SLA** and v1 defines **no k6 thresholds or pass/fail gate** (D21).

| Metric | Run A: 100 events/s offered (saturation) | Run B: 30 events/s offered (sustainable) |
|--------|------------------------------------------|------------------------------------------|
| Window / configuration | 30 s, `RATE=100`, 200 pre-allocated VUs / 300 max | 30 s, `RATE=30`, 60 pre-allocated VUs / 90 max |
| Events attempted / ingested | 3,000 / 3,000 (0 dropped) | 901 / 901 (0 dropped) |
| Ingestion throughput | 100.0 events/s | 30.03 events/s |
| Ingestion latency p95 / p99 | **1.65 s / 1.73 s** | **79.58 ms / 118.45 ms** |
| Ingestion error rate | **0.00%** | **0.00%** |
| Deliveries succeeded / failed | 3,000 / 0 | 901 / 0 |
| Attempts recorded | 3,000 (average 1.0) | 901 (average 1.0) |
| Queue drain after last ingestion | **42.406 s** | **0.063 s** |
| Total pipeline / delivery throughput | 72.158 s / 41.58 deliveries/s | 30.052 s / 29.98 deliveries/s |
| Checks / receiver | 6,004/6,004 passed; 3,000 accepted, 0 rejected | 1,806/1,806 passed; 901 accepted, 0 rejected |

At 100 events/s offered, ingestion stayed error-free while latency grew and a backlog drained at about 41.6 deliveries/s; at 30 events/s offered, the system kept up in real time. The receiver ran in the same Node process as the API/worker and k6 ran in a container on the same host, so both share host resources. Reproduce with [LoadTests/README.md](LoadTests/README.md).

## Scope and deferred work

v1 is deliberately **backend-only**. Out of scope / deferred (see [Docs/decisions.md](Docs/decisions.md) §8 and [Docs/Phase.md](Docs/Phase.md)):

- React dashboard, registration, login, and logout (v2)
- Transactional outbox (the 60-second sweeper covers recovery in v1)
- Data retention/deletion jobs; failed deliveries remain reviewable
- Dual-secret signing rotation with an overlap window (rotation replaces immediately)
- Cursor pagination (offset pagination is sufficient for v1)
- Per-route roles and API key scopes (owner user keys plus bootstrap admin key only)
- Rate limits, alerting/monitoring, audit logging, and Docker resource limits
- Numeric k6 thresholds or any numeric pass/fail gate

## Repository layout and documentation

```text
BackEnd/       API + worker source, Prisma schema/migrations, Dockerfile, tests
Infra/         Local Compose stack and production-like Compose stack + env templates
LoadTests/     k6 scenario, load-test harness, and instructions
Postman/       Collection, environment template, and walkthrough
scripts/       Dependency-free deployment smoke test
Docs/          Decisions, architecture, requirements, runbooks, reports, milestones
```

| Document | What it covers |
|----------|----------------|
| [Docs/decisions.md](Docs/decisions.md) | All engineering decisions (D1–D37, including D4a master-key rotation) |
| [Docs/Architecture.md](Docs/Architecture.md) | Architecture, data relationships, routes, delivery/retry/security design |
| [Docs/Details.md](Docs/Details.md) | Scope, requirements, business rules, acceptance criteria, deferrals |
| [Docs/deployment.md](Docs/deployment.md) | Railway runbook, production Compose fallback, variables, rotation, rollback, troubleshooting |
| [Docs/load-test-report.md](Docs/load-test-report.md) | Full k6 report, environment, metric definitions, reproduction |
| [Docs/acceptance-audit.md](Docs/acceptance-audit.md) | M6.5 Details §11 acceptance audit: 58/58 criteria pass locally, residual gaps and deferrals |
| [Docs/Phase.md](Docs/Phase.md) | Milestone plan and current status |
| [Docs/todo.md](Docs/todo.md) | Per-task deliverables, contract, evidence, commands, and notes |
| [Infra/README.md](Infra/README.md) | Local infrastructure commands and connection details |
| [LoadTests/README.md](LoadTests/README.md) | k6 setup, variables, and isolation from development data |
| [Postman/README.md](Postman/README.md) | Postman/Newman setup, environment variables, coverage |

## Project status

| Milestone | Status | Notes |
|-----------|--------|-------|
| M0–M5 | ✅ Complete | Decisions, skeleton, retries/DLQ, security, full APIs, operational hardening |
| M6.1 Complete the test suite | ✅ Complete | 43 files / 546 tests passing via `npm test` |
| M6.2 k6 load test | ✅ Complete | Report committed with environment details; no thresholds |
| M6.3 Deploy | 🔶 In progress | Dockerfile, production Compose, smoke script, and Railway runbook committed; public URL smoke test awaits manual deploy |
| M6.4 README | ✅ Complete | This document |
| M6.5 Acceptance audit | ✅ Complete | [Docs/acceptance-audit.md](Docs/acceptance-audit.md): 58/58 Details §11 criteria pass locally; M6.3 live deploy verification still pending |

See [Docs/todo.md](Docs/todo.md) for the detailed evidence trail and [Docs/Phase.md](Docs/Phase.md) for the phase plan.
