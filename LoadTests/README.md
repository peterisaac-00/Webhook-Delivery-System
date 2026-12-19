# k6 load test — M6.2

This directory contains the k6 ingestion and queue-drain load test:

| File | Purpose |
|------|---------|
| `k6/ingestion.js` | k6 script: constant-arrival-rate `POST /api/v1/events` ingestion, then control-server polling until every delivery is terminal |
| `stack.mjs` | Local load-test stack: temporary loopback receiver, real API + worker from compiled `BackEnd/dist`, provisioning, and a control server with queue/receiver stats |
| `../Docs/load-test-report.md` | Committed report with environment details and measured throughput, p95/p99 latency, error rate, and drain metrics |

Per D37, k6 is invoked directly with the Docker image (`grafana/k6:2.4.0`); no npm script wraps it.

## How it works

- The stack runs the real API and worker (`PROCESS_ROLE=all`) against PostgreSQL and Redis.
- Endpoint creation uses `ALLOW_INSECURE_HTTP=true` for the local receiver.
- The harness injects the existing test-only SSRF seam and permits only its own exact loopback receiver address. Production SSRF validation is unchanged, and no environment variable disables it.
- k6 calls `POST /api/v1/events` at a fixed arrival rate and checks `202`, `event_id`, and `delivery_count`.
- During teardown k6 polls `/control/stats` until `pending` and `retrying` are zero, then records queue drain time, delivery outcomes, and receiver counts.
- D21: there are no k6 thresholds and no numeric pass/fail gate. The script reports metrics and checks; it does not enforce an SLA.

## Run

From `BackEnd/`, build the compiled modules used by the harness (once):

```powershell
npm run build
```

Use a dedicated schema and Redis index so a development worker does not consume load-test jobs:

```powershell
$env:DATABASE_URL = "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_load"
$env:REDIS_URL = "redis://localhost:6379/14"
npm run migrate
```

Start the load-test stack in terminal 1 (from `BackEnd/`):

```powershell
$env:DATABASE_URL = "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=webhook_load"
$env:REDIS_URL = "redis://localhost:6379/14"
$env:WORKER_CONCURRENCY = "5"
node ../LoadTests/stack.mjs
```

Copy `api_key` and `endpoint_id` from the printed `LOAD_SESSION` line. If `LOAD_SESSION_FILE` is set, the same session is written to that file.

Run k6 in terminal 2 (from the repository root; Docker Desktop resolves `host.docker.internal` to the host):

```powershell
docker run --rm `
  -v "${PWD}/LoadTests/k6:/scripts:ro" `
  grafana/k6:2.4.0 run /scripts/ingestion.js `
  -e BASE_URL=http://host.docker.internal:3000 `
  -e CONTROL_URL=http://host.docker.internal:3100 `
  -e API_KEY=<api_key from LOAD_SESSION> `
  -e EVENT_TYPE=load.test `
  -e RATE=100 `
  -e DURATION=30s `
  -e DRAIN_TIMEOUT_SECONDS=120
```

On Linux, add `--add-host=host.docker.internal:host-gateway` to the `docker run` command.

Stop the stack cleanly with `Ctrl+C` (or `POST /control/shutdown` on the control port).

## k6 variables

| Variable | Default | Meaning |
|----------|---------|---------|
| `BASE_URL` | `http://127.0.0.1:3000` | API origin reachable from k6 |
| `CONTROL_URL` | `http://127.0.0.1:3100` | Control server origin reachable from k6 |
| `API_KEY` | required | Provisioned load-test user key from `LOAD_SESSION` |
| `EVENT_TYPE` | `load.test` | Event type matched by the load endpoint |
| `RATE` | `100` | Events per second (constant arrival rate) |
| `DURATION` | `30s` | Ingestion scenario duration |
| `PRE_ALLOCATED_VUS` | `max(10, RATE * 2)` | Pre-allocated VUs |
| `MAX_VUS` | `max(50, RATE * 3)` | Maximum VUs |
| `DRAIN_TIMEOUT_SECONDS` | `120` | Maximum wait for queue drain during teardown |
| `EXPECTED_DELIVERY_COUNT` | `1` | Expected fan-out count per event |
| `PADDING_BYTES` | `128` | Extra bytes in the event payload |

## Stack variables (in addition to `BackEnd/.env`)

| Variable | Default | Meaning |
|----------|---------|---------|
| `LOAD_API_PORT` | `3000` | API listen port |
| `LOAD_CONTROL_PORT` | `3100` | Control server port |
| `LOAD_CONTROL_HOST` | `0.0.0.0` | Control bind address (needs to be reachable from the k6 container) |
| `LOAD_EVENT_TYPE` | `load.test` | Event type created on the load endpoint |
| `LOAD_SESSION_FILE` | unset | Optional path to write the JSON session (includes the throwaway API key) |
| `WORKER_CONCURRENCY` | `5` | Existing D32 worker concurrency setting |
