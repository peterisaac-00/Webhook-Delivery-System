# M6.2 — k6 Load Test Report

*Run date:* 2026-12-19  
*Status:* Complete  
*Decision reference:* D21 (k6 records throughput, p95/p99 latency, and error rate; v1 defines no numeric thresholds and no numeric pass/fail gate)

## Scope

The load test exercises the complete ingestion-to-delivery path:

1. `POST /api/v1/events` with a user API key at a fixed arrival rate.
2. Event and pending delivery persisted by the API.
3. BullMQ job enqueued and consumed by the real worker.
4. Signed `POST` delivered to one local webhook receiver.

The test records throughput, ingestion p95/p99 latency, error rate, queue drain time, delivery outcomes, and receiver counts. In line with D21, the k6 script defines **no thresholds**; checks are reported without a numeric pass/fail gate.

## Environment details

| Item | Value |
|------|-------|
| Host OS | Microsoft Windows 11 Pro, version 10.0.26200, build 26200 |
| CPU | AMD Ryzen 7 5800U with Radeon Graphics, 8 cores / 16 logical processors |
| Memory | 15.31 GB |
| Node.js | v24.16.0 |
| npm | 11.13.0 |
| Docker Engine | 29.7.2 |
| Docker Compose | v5.3.1 |
| k6 | `grafana/k6:2.4.0` (Docker image, D35/D37) |
| PostgreSQL | 16.16 (`postgres:16.16-alpine`) from `Infra/docker-compose.yml` |
| Redis | 7.4.12 (`redis:7.4.12-alpine`) from `Infra/docker-compose.yml` |
| Load database | Dedicated PostgreSQL schema `webhook_load`, migrated with `npm run migrate` |
| Load queue | Redis database index `14` (`redis://localhost:6379/14`) |
| Application process | `PROCESS_ROLE=all` (API + worker + sweeper in one process), `WORKER_CONCURRENCY=5` |
| Application build | `BackEnd/dist` produced by `npm run build` |
| Endpoint transport | `ALLOW_INSECURE_HTTP=true` for the local loopback receiver |
| SSRF policy | Production classifier unchanged; the harness injects the existing test seam and permits only its own exact loopback receiver address |
| Logging | Default Pino JSON output at `info`; stdout redirected to a file |
| Delivery policy | Unchanged: 10-second request timeout, 5 total attempts, 1s/2s/4s/8s full-jitter backoff |
| Load generator placement | k6 container on the same host, connecting through `host.docker.internal` to ports `3000` (API) and `3100` (control) |
| Receiver | Temporary loopback `127.0.0.1:<ephemeral>/webhook` HTTP server in the load-test harness; returns `200 ok` immediately, accepts `POST` with valid header shape, and records counts |
| Event payload | `type: load.test`; payload includes `seq`, `vu`, a message, and 128 bytes of padding (about 220 bytes total JSON body) |
| Fan-out | One active endpoint matching `load.test`; `delivery_count = 1` per event |

### Measurement definitions

| Metric | Definition |
|--------|------------|
| Ingestion throughput | Successful event ingestions divided by the configured 30-second ingestion window (`ingestion_throughput_events_per_second`) |
| Ingestion latency | k6 custom Trend `ingestion_latency` from the `POST /api/v1/events` request (control polling is tagged separately and excluded) |
| Error rate | Unsuccessful ingestion requests divided by issued ingestion requests (`ingestion_success` inverted; HTTP-level `http_req_failed` also reported) |
| Queue drain | Last event creation timestamp to last terminal delivery update timestamp (`queue_drain_seconds`), polled until `pending = 0` and `retrying = 0` |
| Delivery throughput | Total deliveries divided by the full first-event-to-last-delivery pipeline duration (`delivery_throughput_events_per_second`) |

## Runs

Both runs used the committed scripts in `LoadTests/` and a fresh load user/endpoint per harness start. Each k6 run starts a new measurement window through `POST /control/run/start`.

### Run A — 100 events/s offered (saturation/backlog run)

Configuration: `RATE=100`, `DURATION=30s`, `PRE_ALLOCATED_VUS=200`, `MAX_VUS=300`, `DRAIN_TIMEOUT_SECONDS=120`.

| Metric | Result |
|--------|--------|
| Events attempted / ingested | 3,000 / 3,000 |
| Dropped iterations | 0 |
| Ingestion throughput | 100.0 events/s (3,000 events in 30 s) |
| Ingestion latency avg / median | 1.03 s / 1.01 s |
| Ingestion latency p95 | **1.65 s** (1,650 ms) |
| Ingestion latency p99 | **1.73 s** (1,730 ms) |
| Ingestion latency min / max | 294.24 ms / 1.76 s |
| Ingestion error rate | **0.00%** (3,000 / 3,000 successful; `http_req_failed` 0 / 3,083 including control requests) |
| Checks | 6,004 / 6,004 passed (100%) |
| Deliveries created | 3,000 |
| Deliveries succeeded | 3,000 (`success`) |
| Deliveries failed / retrying / pending | 0 / 0 / 0 |
| Attempts recorded | 3,000 (average 1.0 per delivery; no retries needed) |
| Queue drain after last ingestion | **42.406 s** |
| Total pipeline (first event → last delivery) | 72.158 s |
| Delivery throughput | 41.58 deliveries/s (3,000 / 72.158 s) |
| Receiver accepted | 3,000 requests, 3,000 unique event IDs, 0 rejected, 0 missing headers |
| Application warnings/errors | 0 `warn`/`error`/`fatal` lines in the Pino JSON log for both runs |

At 100 events/s the API accepted every scheduled request with no HTTP errors, while the worker/queue drain sustained about 41.6 deliveries/s. A backlog built during ingestion and drained 42.406 s after the last event; every delivery completed on attempt 1.

### Run B — 30 events/s offered (sustainable run)

Configuration: `RATE=30`, `DURATION=30s`, `PRE_ALLOCATED_VUS=60`, `MAX_VUS=90`, `DRAIN_TIMEOUT_SECONDS=120`.

| Metric | Result |
|--------|--------|
| Events attempted / ingested | 901 / 901 |
| Dropped iterations | 0 |
| Ingestion throughput | 30.03 events/s (901 events in 30 s) |
| Ingestion latency avg / median | 47.88 ms / 42.11 ms |
| Ingestion latency p95 | **79.58 ms** |
| Ingestion latency p99 | **118.45 ms** |
| Ingestion latency min / max | 34.62 ms / 134.87 ms |
| Ingestion error rate | **0.00%** (901 / 901 successful; `http_req_failed` 0 / 904 including control requests) |
| Checks | 1,806 / 1,806 passed (100%) |
| Deliveries created / succeeded | 901 / 901 (`success`) |
| Deliveries failed / retrying / pending | 0 / 0 / 0 |
| Attempts recorded | 901 (average 1.0 per delivery) |
| Queue drain after last ingestion | **0.063 s** (63 ms) |
| Total pipeline (first event → last delivery) | 30.052 s |
| Delivery throughput | 29.98 deliveries/s (901 / 30.052 s) |
| Receiver accepted | 901 requests, 901 unique event IDs, 0 rejected, 0 missing headers |

At 30 events/s the system kept up in real time: latency stayed in the tens of milliseconds and the queue emptied 63 ms after the final ingestion.

## Summary

| | Run A (100/s offered) | Run B (30/s offered) |
|---|---|---|
| Ingestion throughput | 100.0 events/s | 30.03 events/s |
| Ingestion p95 latency | 1.65 s | 79.58 ms |
| Ingestion p99 latency | 1.73 s | 118.45 ms |
| Ingestion error rate | 0.00% | 0.00% |
| Queue drain after ingestion | 42.406 s | 0.063 s |
| Delivery throughput | 41.58 deliveries/s | 29.98 deliveries/s |
| Final failed deliveries | 0 | 0 |

These numbers describe this single-host Windows/Docker Desktop environment and are not an SLA; no threshold or pass/fail gate is defined for v1 (D21). The receiver ran in the same Node process as the API/worker harness, and k6 ran in a container on the same host, so both share host CPU and disk with the system under test.

## Reproduce

From `BackEnd/` (after `npm run build` and migrating `schema=webhook_load`):

```powershell
$env:DATABASE_URL = "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_load"
$env:REDIS_URL = "redis://localhost:6379/14"
$env:WORKER_CONCURRENCY = "5"
node ../LoadTests/stack.mjs
```

Then from the repository root, using the key from the printed `LOAD_SESSION` line:

```powershell
docker run --rm `
  -v "${PWD}/LoadTests/k6:/scripts:ro" `
  grafana/k6:2.4.0 run /scripts/ingestion.js `
  -e BASE_URL=http://host.docker.internal:3000 `
  -e CONTROL_URL=http://host.docker.internal:3100 `
  -e API_KEY=<api_key> `
  -e EVENT_TYPE=load.test `
  -e RATE=100 `
  -e DURATION=30s `
  -e DRAIN_TIMEOUT_SECONDS=120
```

Use `-e RATE=30` for Run B. Full setup, environment variables, and Linux `--add-host` notes are in `LoadTests/README.md`.

## Artifacts

| File | Purpose |
|------|---------|
| `LoadTests/k6/ingestion.js` | k6 ingestion scenario, custom metrics, and queue-drain teardown |
| `LoadTests/stack.mjs` | Load-test harness: real API/worker, loopback receiver, provisioning, and control/stats endpoint |
| `LoadTests/README.md` | Run instructions and configuration reference |
| `Docs/load-test-report.md` | This report |
