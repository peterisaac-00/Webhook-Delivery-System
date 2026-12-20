# Engineering Decisions — v1

## 1 : Status

    Current status
        M0.1, M0.2, and M0.3 complete; M0 ready for owner sign-off
        Details.md open questions are resolved in D24-D37 or explicitly deferred in sections 8 and 9

    Purpose
        These decisions resolve the open questions that would otherwise block M1
        If implementation needs a rule not listed here, stop and ask
        Do not silently invent one

## 2 : Identifiers, Users, Keys, and Secrets

    D1 : Identifiers
        Use UUID v4 for every primary key
        The event UUID is the persistent X-Webhook-Event-Id header
        Larger indexes than bigint, but IDs are non-guessable, safe to expose, and stable for receiver deduplication

    D2 : Users
        User has id, unique email, optional name, created_at, and updated_at
        No password or session columns
        v1 has no login; email is the stable out-of-band provisioning identifier

    D3 : API keys
        Format is whk_<32 random bytes, base64url>
        Store a SHA-256 hash, an 8-character prefix, and the last four characters
        The prefix is the first 8 characters of the random part after the whk_ marker; last_four is the final 4 characters of the full key
        Return the plaintext key once
        Look up by hash
        SHA-256 is sufficient for high-entropy random keys
        Prefix and last-four support identification without exposing the key

    D4 : Signing secrets
        Generate a cryptographically secure 32-byte secret per endpoint in the format whsec_<base64url(32 random bytes)>
        Return it exactly once in the POST /api/v1/endpoints response
        Return it exactly once in the POST /api/v1/endpoints/:id/rotate-secret response
        Never expose it through GET, list, or normal PATCH
        Reject client-supplied secret fields on create and update
        Store AES-256-GCM ciphertext (iv:tag:ciphertext) using SECRET_ENCRYPTION_KEY
        Encode iv, tag, and ciphertext as base64url and join them with colons
        Use a random 12-byte IV, a 16-byte authentication tag, and secret_key_version starting at 1
        Runtime decryption is worker-only: the API may encrypt a newly generated secret on create and rotate, but only the worker decrypts a stored secret during normal operation
        The offline master-key rotation tool in D4a is a maintenance procedure outside the API and worker runtime and is the only other decryptor
        SECRET_ENCRYPTION_KEY is a base64-encoded 32-byte value; startup validation rejects any other decoded length
        Sign with the UTF-8 bytes of the complete returned secret, including the prefix
        v1 has no dual-secret rotation
        Rotation immediately replaces the previous secret, so the receiver must be updated before the next delivery attempt
        Protects database dumps and backups
        Trade-off: the master key is a single env secret and its rotation requires re-encrypting every stored secret in v1

    D24 : API key rotation
        v1 has no dedicated key-rotation route
        Rotate a key by creating a new key with POST /api/v1/api-keys and deleting the old key with DELETE /api/v1/api-keys/:id
        Deletion takes effect immediately; requests using a deleted key return 401
        Reuses the documented admin routes and avoids adding an undocumented endpoint

## 3 : Stack and Authentication

    D5 : Stack
        Node.js LTS + TypeScript, Express, Prisma + Prisma Migrate, PostgreSQL 16, Redis 7, BullMQ, Zod, Pino, Vitest + Supertest, k6, Docker Compose
        Familiar tools keep effort on the hard parts: queueing, retries, signatures, and SSRF
        Prisma owns schema and migrations; no second migration tool

    D6 : Auth transport
        User-facing routes use Authorization: Bearer <user-key>
        API-key management uses X-Bootstrap-Key: <bootstrap-key>
        The bootstrap key is env-only as BOOTSTRAP_API_KEY, a high-entropy string, never stored in the database, and authorizes only /api/v1/api-keys
        Compare bootstrap and user key values in constant time
        User keys never authorize admin routes
        Separate headers make the role boundary explicit and prevent key-type confusion

    D7 : Ownership
        A User API Key authorizes event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry
        Access is restricted to resources owned by that user
        Derive user_id from the key, never from a user-supplied field
        Reject unexpected user_id fields in user-facing bodies
        Admin API-key creation must explicitly specify the target user_id
        Ownership of deliveries and attempts is verified through their event and endpoint
        Manual retry verifies the original delivery, event, and endpoint
        The bootstrap key authorizes only /api/v1/api-keys and no user data routes
        Resolves the open ownership question with the simplest safe rule
        v1 has no API key scopes; ingest/manage scopes are deferred to v2

## 4 : Event and Delivery Rules

    D8 : Event types
        Store event_types as a PostgreSQL String[] on endpoints
        Values are free-form, trimmed, and matched case-sensitively
        Fan-out targets active endpoints owned by the event's user whose list contains the event type
        Simple to query and validate
        A fixed taxonomy or case-insensitive matching can be added later

    D9 : Delivery cardinality
        Ingestion creates one pending delivery per matching endpoint
        Do not add a unique (event_id, endpoint_id) constraint because manual retries create new delivery rows
        No matching endpoint means the event is stored with zero deliveries and ingestion returns 202
        Preserves retry history per attempt cycle
        The read API may show several deliveries for the same event/endpoint pair

    D10 : Retry policy
        BullMQ delayed jobs are the scheduler
        Use 5 total attempts per delivery (initial + 4 retries)
        Delays are 1s, 2s, 4s, and 8s with full jitter
        The request timeout is 10 seconds
        Statuses are pending, retrying, success, and failed
        Full jitter spreads load; BullMQ owns delays so request handling stays non-blocking
        The database remains the audit source of truth

    D11 : Result classification
        2xx is success
        408, 425, 429, 5xx, network errors, and timeouts are retryable
        Other 4xx responses are terminal failures
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        Retries transient failures without hammering permanent client errors
        The list lives in one classifier

    D12 : Manual retry
        Only failed deliveries are eligible
        Manual retry creates a new delivery row for the same event/endpoint with a fresh 5-attempt cycle
        It returns the new delivery ID
        The original remains failed for audit
        Keeps the 5-attempt rule per delivery and preserves history
        Callers must follow the new delivery ID

    D13 : Signature
        Sign HMAC-SHA256(secret, <unix-seconds> + "." + rawBody) and send lowercase hex
        Headers: X-Webhook-Event-Id, X-Webhook-Timestamp, X-Webhook-Signature
        Document a 300-second receiver tolerance
        Binds the payload to time to limit replay
        Raw-body signing requires storing the exact payload
        Dual-secret rotation is deferred to v2

    D14 : SSRF
        Validate on endpoint create/update and immediately before every delivery
        Parse the URL and require an absolute http/https URL without embedded credentials or fragments (D29/D30)
        Resolve the hostname with dns.promises.lookup(hostname, { all: true, verbatim: true }) so every A and AAAA record is returned from the system resolver; no second resolver is used
        Normalize every returned address. Treat IPv4-mapped IPv6 (::ffff:0:0/96) and IPv4-compatible IPv6 (::/96) as their embedded IPv4 address for classification, and reject zone IDs
        Block if any resolved address is loopback, private, link-local, or unspecified:
            IPv4: 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, and 0.0.0.0
            IPv6: ::1, fc00::/7, fe80::/10, and ::
        Reject the whole endpoint if any record is blocked (fail closed); do not select a safe record from a mixed answer
        If all records are allowed, keep the validated address list and do not resolve the hostname again for this delivery
        Connect only to a validated address. Keep the original URL hostname as the HTTP Host header and, for HTTPS with a DNS hostname, as TLS SNI:
            For a DNS hostname, pass a custom lookup to the HTTP client that returns the pinned validated address while hostname and servername remain the original hostname; the lookup honors Node's callback signature, including all: true, and default certificate verification then checks the certificate against that hostname
            For an HTTPS IP-literal URL there is no DNS hostname; omit SNI and let default certificate verification check the IP SAN
            When the URL host is an IPv6 literal, the Host header brackets it, for example [2001:db8::1]:8443
            Never disable certificate verification, and never reuse a pooled socket across resolutions; agent is false or keep-alive is off
        The delivery-time 10-second deadline starts before DNS validation and bounds it; a resolver that does not return in time is a retryable network error
        Try the validated addresses within that shared 10-second deadline, using a bounded per-address connect timeout or Node autoSelectFamily so one unreachable address does not starve the rest; a failed connection may try another validated address, but never a re-resolved one
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        A blocked address at create/update returns 400 ssrf_blocked (D31); at delivery time it records an attempt with status_code null, error_code ssrf_blocked, and a terminal classification, then marks the delivery failed without retry (D27/D31)
        DNS failure at create/update returns 400 validation_error; DNS failure at delivery time is a retryable network error (D27)
        Removes the redirect re-check race and the DNS rebinding window because the socket never performs a second lookup
        Targets that rely on redirects must use their final URL

    D15 : Queue reliability and delivery claim
        The database is the source of truth
        Commit event and deliveries, then enqueue
        If enqueue fails, ingestion still returns 202
        One BullMQ job represents one delivery. Use jobId = delivery.id (a UUID with no colon) and keep that same job for every retry by moving it to delayed; a retry does not add a second job
        Completed and failed BullMQ jobs are removed so a lost or terminal job can be re-added with the same jobId; removing a BullMQ job does not delete delivery history because the database remains the audit source
        Delivery rows carry attempt_count, claim_token, claim_expires_at, and next_attempt_at
        A worker claims a delivery with one atomic UPDATE that succeeds only when status is pending or retrying, attempt_count < 5, next_attempt_at is null or due, and claim_token is null or claim_expires_at has passed
        The successful UPDATE sets claim_token to a fresh worker token, claim_expires_at to now() + 30 seconds, and updated_at to now()
        A failed claim writes no attempt and changes no delivery status. If the only reason is that next_attempt_at is still in the future, the worker moves the job to delayed until that time; otherwise it completes the BullMQ job without throwing because the delivery is owned by another worker, is terminal, or has exhausted its attempts
        The 30-second lease is not renewed; the 10-second request timeout plus local work fits inside it. A crashed worker's lease expires and the recovered job may claim again
        An attempt number is assigned only in the result transaction after the HTTP request, as attempt_count + 1, and is inserted with a unique (delivery_id, attempt_number) constraint
        The result transaction locks the delivery row and verifies claim_token still matches; a mismatched token discards the result because another worker now owns the delivery
        The same commit clears claim_token and claim_expires_at, inserts the attempt, updates attempt_count, status, and updated_at, and sets next_attempt_at when a retry follows
        The result transaction commits before the worker moves the job to delayed or completes it; a crash between the two is recovered by the sweeper from the committed next_attempt_at
        attempt_count increments only when the attempt row is inserted. A crash before the result transaction leaves the number unused, so a recovered run reuses it and attempt numbers stay contiguous from 1
        State transitions: an attempt that succeeds sets status success; a terminal result or a failed attempt 5 sets status failed; a retryable failure with attempt_count < 5 sets status retrying and next_attempt_at to now() plus the jittered delay; claiming never changes status. success and failed are terminal and are never claimable
        Manual retry creates a new delivery row with attempt_count 0 and status pending, so it gets a fresh 1-through-5 cycle
        The sweeper runs every 60 seconds. It selects pending/retrying deliveries with attempt_count < 5 and updated_at older than 60 seconds whose current job is missing or terminal
        Existing BullMQ job states that suppress a sweeper enqueue are waiting, delayed, active, prioritized, and waiting-children. Any other state, including completed, failed, or unknown/missing, does not suppress an enqueue; a terminal job record is removed before re-adding
        A paused queue leaves its jobs in waiting, so a paused queue also suppresses duplication
        The sweeper also skips deliveries whose claim_expires_at is still in the future, even if the job state looks stale
        When the sweeper re-adds a job whose next_attempt_at is in the future, it adds it with that delay so the backoff is preserved
        A duplicate job that reaches a worker either loses the atomic claim and completes without side effects or is moved back to its next_attempt_at; concurrent execution of one delivery is prevented while a claim is live, and a crashed worker can still cause an at-least-once duplicate after its lease expires
        Transactional outbox is deferred
        The sweeper is simple and recovers both enqueue failures and lost jobs
        Duplicate enqueue attempts are possible but collapse under the deterministic jobId; duplicate HTTP deliveries remain possible after a crash because delivery is at-least-once, and receivers deduplicate by event ID

    D25 : Delivery HTTP contract
        Workers send POST requests with Content-Type: application/json
        The body is the exact serialized value of the event's payload field as stored at ingestion
        Events store the payload twice: JSONB payload for queries and raw_payload text for signing and delivery
        Headers are X-Webhook-Event-Id, X-Webhook-Timestamp (Unix seconds), and X-Webhook-Signature (lowercase hex)
        User-supplied delivery headers are not supported in v1
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        The 10-second timeout covers DNS, TCP connect, TLS, request upload, and response body read
        The response body is read through a hard 4,096-byte cap (D34); after the cap the remaining stream is discarded and never buffered
        Storing raw_payload preserves byte-exact signing while JSONB keeps payloads queryable

    D26 : Retry limits and elapsed time
        A delivery gets at most 5 total attempts: the initial attempt plus 4 retries
        Attempt numbers are 1 through 5 and are unique per delivery
        Delays between attempts are 1s, 2s, 4s, and 8s using full jitter, where each delay is random between 0 and the base delay
        Each HTTP request times out after 10 seconds; the timeout covers DNS, connect, TLS, upload, and response body read
        Attempt numbers are assigned by the database claim in D15, never by BullMQ's attemptsMade counter
        There is no separate wall-clock failure deadline; a delivery becomes failed when attempt 5 fails or a terminal result is classified
        Worst case is about 65 seconds per delivery (5 timeouts plus the four backoff waits) before the retry budget is exhausted
        The database remains the audit source of truth; BullMQ owns the delay

    D27 : Retry classification for validation and SSRF failures
        Request validation failures return 400 and never create an event or delivery
        SSRF rejection at delivery time records an attempt with status_code null, error_code ssrf_blocked, and classification terminal, then marks the delivery failed without retrying
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        408, 425, 429, 5xx, network errors, and timeouts are retryable
        Other 4xx responses are terminal
        Every attempt records its classification so the delivery history explains the outcome

## 5 : API Behavior

    D16 : Delete behavior
        Endpoints use soft delete (deleted_at, is_active=false); delivery history is retained
        API keys hard delete
        Users and events have no delete routes in v1
        Database cascades are limited to event -> deliveries -> attempts for future cleanup
        Preserves failed-delivery and DLQ evidence
        Soft-deleted endpoints are excluded from lists and fan-out

    D17 : List APIs
        Use limit (default 20, max 100) and offset (default 0)
        Order by created_at DESC, id DESC
        Add filters only where documented, such as delivery status
        Simple and predictable pagination
        Cursor pagination is deferred until volume requires it

    D18 : Errors
        JSON shape: { "error": { "code": string, "message": string, "details"?: object } }
        Use 400 for validation
        Use 401 for missing or invalid credentials
        Use 403 when a valid credential type accesses a route it may not use
        Use 404 for missing records and resources not owned by the authenticated user
        Use 409 for conflicts
        Use 413 for oversized request bodies
        Use 415 for unsupported media types
        Use 500 for internal errors
        Canonical codes: validation_error (400), unauthorized (401), forbidden (403), not_found (404), conflict (409), payload_too_large (413), unsupported_media_type (415), ssrf_blocked (400), internal_error (500)
        No stack traces in responses
        One contract for the API, tests, and Postman
        Internal details stay in logs

    D28 : Ingestion API contract
        POST /api/v1/events accepts application/json
        Request body is { "type": string, "payload": object | array }
        type is trimmed, 1-100 characters, free-form, and matched case-sensitively
        payload is stored as JSONB plus raw_payload text, where raw_payload is the byte-exact serialization of the payload field
        Client-supplied id, event_id, user_id, created_at, updated_at, and secret fields are rejected
        Success returns 202 with { "event_id": "<uuid>", "delivery_count": <integer> }
        No matching endpoint returns 202 with delivery_count 0
        Fan-out and enqueue happen after the event and delivery rows commit

    D29 : Payload size and input validation
        The maximum request body for POST /api/v1/events is 1 MiB (1,048,576 bytes); larger bodies return 413
        Requests must use Content-Type: application/json; other media types return 415
        JSON bodies must be objects; payload must be an object or array
        Endpoint URLs are absolute http/https URLs, at most 2048 characters, without embedded credentials or fragments
        event_types is trimmed, de-duplicated, at most 50 entries, and each entry is 1-100 characters
        Path IDs must be valid UUIDs; malformed IDs return 400
        Pagination uses limit 1-100 (default 20) and offset >= 0 (default 0)
        All request bodies are validated with Zod; unknown user-facing fields are rejected
        Validation errors use the D18 error shape with code validation_error and a details object

    D30 : Endpoint transport policy
        Endpoint URLs must use https in v1
        http is accepted only when ALLOW_INSECURE_HTTP=true, which defaults to false and is intended for local testing only
        Inbound production traffic must terminate TLS at the deployment proxy; the Node process may speak HTTP inside the private network
        Local development and tests may use plain HTTP
        SSRF checks apply to both schemes

    D31 : SSRF rejection error
        A rejected endpoint URL returns 400 with code ssrf_blocked
        The message is generic: "Endpoint URL is not allowed"
        details may include a category such as loopback, private, link-local, or unspecified
        A redirected response is not an SSRF URL rejection; redirects are handled by the delivery classification rule. Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        The response never includes the resolved IP address
        At delivery time the attempt records status_code null, error_code ssrf_blocked, and a terminal classification, and the delivery becomes failed without retry

    D34 : API representations and success codes
        All timestamps are ISO 8601 UTC strings; all IDs are UUID strings
        Endpoint: id, url, is_active, event_types, created_at, updated_at; never secret, ciphertext, secret_key_version, or deleted_at
        Endpoint create returns 201 with the endpoint representation plus the plaintext secret once; rotate-secret returns 200 with the endpoint representation plus the new plaintext secret once
        Endpoint list, detail, and PATCH return 200; DELETE returns 204
        Event: id, type, payload, created_at; user_id is omitted
        Delivery: id, event_id, endpoint_id, status, attempt_count, created_at, updated_at
        Attempt: id, delivery_id, attempt_number, status_code, response_body, error, classification, created_at; response_body is capped at 4,096 bytes while reading, decoded as UTF-8 with replacement, and never buffers the full response
        API key: id, user_id, prefix, last_four, created_at; create returns 201 with the representation plus the plaintext key once; list returns 200; delete returns 204
        List responses use { "data": [...], "pagination": { "limit", "offset", "total" } }
        Manual retry returns 201 with { "delivery_id": "<uuid>" }
        GET and PATCH return 200; POST creates return 201; ingestion returns 202; DELETE returns 204
        Empty lists return data: [] and total: 0

## 6 : Operations and Validation

    D19 : Logging
        Use Pino JSON logs with request/job IDs and event, delivery, and attempt IDs
        Redact Authorization, X-Bootstrap-Key, API keys, signing secrets, and payload bodies
        Traceable without leaking credentials
        Payload debugging requires an approved opt-in

    D20 : Retention
        No automatic retention or deletion in v1
        Events, deliveries, attempts, and failed deliveries persist
        Retention policy is deferred
        Keeps DLQ review simple
        Storage growth is accepted for this project

    D21 : k6
        Run k6 to record throughput, p95/p99 latency, and error rate
        v1 defines no numeric k6 thresholds and no numeric pass/fail gate
        Report the measured results with the environment details
        This shows measured behavior without inventing an SLA the docs do not define

    D22 : Testing
        Use Vitest + Supertest
        Unit-test pure logic
        Integration-test against real PostgreSQL and Redis from Compose
        API-test routes, auth, and ownership
        Do not mock the database for integration tests
        Catches schema and queue integration bugs
        Slightly slower suite is acceptable

    D23 : Deployment
        Chosen target: Railway, deployed manually from the dashboard
        One production image (BackEnd/Dockerfile) runs both roles from D36 as two Railway services: PROCESS_ROLE=api with a public HTTPS domain and PROCESS_ROLE=worker with no domain
        PostgreSQL and Redis are Railway-managed services reached over the project private network; inbound TLS terminates at the Railway proxy (D30) and ALLOW_INSECURE_HTTP stays false
        Migrations and first-user provisioning run outside the runtime image from an operator machine with the Prisma CLI against the Postgres public TCP proxy URL (DATABASE_PUBLIC_URL), because the runtime image omits devDependencies (D35, D37)
        SECRET_ENCRYPTION_KEY and BOOTSTRAP_API_KEY are Railway service variables shared by both roles and are never committed
        Railway-managed PostgreSQL and Redis engine versions are platform-managed; the D35 pins for Node 24.23.0, PostgreSQL 16.16, and Redis 7.4.12 apply to the Dockerfile and the Compose images
        The Compose stack remains the deployment contract and the local production-image verification path through Infra/docker-compose.prod.yml, which also serves as the self-hosted fallback
        Runbook and manual steps live in Docs/deployment.md
        M6.3 is complete only when the public Railway URL passes the end-to-end smoke test

    D32 : Worker concurrency
        WORKER_CONCURRENCY controls BullMQ worker concurrency
        Default is 5, minimum 1, maximum 50
        Invalid values cause startup validation to fail
        A higher concurrency does not run the same delivery twice concurrently because every attempt must win the atomic claim in D15; a crashed worker can still cause an at-least-once duplicate after its lease expires
        One worker process is assumed in v1; horizontal scaling is allowed because BullMQ distributes jobs and the D15 claim is cross-process

    D33 : Operational deferrals
        Rate limits are deferred; v1 applies no per-key or per-IP throttling
        Alerting and monitoring are deferred; structured Pino logs are the only operational signal
        Audit logging is deferred; request and job logs cover traceability but are not an audit trail
        Docker resource limits are deferred; Compose runs without CPU or memory caps
        Retention is deferred and v1 defines no numeric k6 thresholds, as recorded in section 8
        These deferrals keep v1 inside the documented scope

## 7 : Master Encryption Key Rotation

    D4a : SECRET_ENCRYPTION_KEY rotation
        Rotate SECRET_ENCRYPTION_KEY through an offline re-encryption procedure, not a runtime route
        Stop the API and worker so no delivery or endpoint write is using the old key
        Run a one-off operator maintenance command that decrypts every endpoint secret with the old key, re-encrypts it with the new key, and increments secret_key_version
        The maintenance command is outside the API and worker runtime and is the only permitted non-worker decryptor
        Restart with the new key
        Verify the migrated ciphertexts before discarding the old key
        D4 runtime worker-only decryption remains true for the API and worker; it does not apply to this offline tool

## 8 : Decisions Deliberately Deferred

    Transactional outbox
        Deferred to Post-v1
        Reason: the sweeper covers the failure mode with less code

    Endpoint-secret rotation window
        Deferred to v2
        Reason: v1 rotation immediately replaces the previous secret; dual-secret verification is not required yet

    Cursor pagination
        Deferred to Post-v1
        Reason: offset pagination is enough for the expected demo volume

    Retention/deletion jobs
        Deferred to Post-v1
        Reason: failed deliveries must remain reviewable

    Numeric load-test thresholds
        Not defined in v1
        Reason: k6 still records throughput, p95/p99 latency, and error rate, but no SLA or numeric pass/fail gate is defined

    Per-route roles and API key scopes
        Deferred to v2
        Reason: v1 only needs owner-scoped user keys and the bootstrap admin key

    Rate limits
        Deferred to Post-v1
        Reason: no rate-limit policy or threshold is documented for v1

    Alerting and monitoring
        Deferred to Post-v1
        Reason: structured logs are enough for the v1 demo and tests

    Audit logging
        Deferred to Post-v1
        Reason: request and job logs provide traceability without a separate audit trail

    Docker resource limits
        Deferred to Post-v1
        Reason: the demo runs on a single developer machine; no CPU or memory budget is defined

    v1 acceptance boundary
        Data retention and automatic deletion are excluded from v1 acceptance (D20)
        Numeric k6 thresholds and any numeric pass/fail gate are excluded from v1 acceptance (D21)
        k6 still records throughput, p95/p99 latency, and error rate with environment details (D21)
        Acceptance reviews neither require a retention window nor a numeric k6 threshold result

## 9 : Open Questions Resolution Map

    Details.md open question                   Resolution
    Rate limits                                Deferred (section 8)
    Payload size limits                        D29
    Ingestion request and response schemas     D28
    Delivery HTTP method and content type      D25
    Maximum elapsed time before failed         D26
    Retry behavior for validation or SSRF      D27
    Alerting and monitoring                    Deferred (section 8)
    TLS or HTTPS requirements                  D30
    API key rotation                           D24
    Exact error for a rejected endpoint URL    D31
    Input validation rules                     D29
    Audit logging                              Deferred (section 8)
    Maximum concurrency                        D32
    Docker resource limits                     Deferred (section 8)

## 10 : Stack Versions and Scripts

    D35 : Version lock
        Runtime: Node.js 24.23.0 (LTS, Krypton) and npm 11.21.3
        Language: TypeScript 7.0.2
        HTTP: Express 5.3.0
        ORM: Prisma CLI 7.10.1 and @prisma/client 7.10.1
        Prisma 8.x is still a release candidate; v1 uses the latest stable 7.x line (7.10.1)
        Database: PostgreSQL 16.16 via postgres:16.16-alpine
        Queue: Redis 7.4.12 via redis:7.4.12-alpine, BullMQ 6.7.12, and ioredis 6.1.1
        Validation: Zod 4.6.7
        Logging: Pino 10.4.0 with pino-http 11.0.0
        Tests: Vitest 5.1.2 with Supertest 7.3.2
        Load tests: k6 2.4.0, run from grafana/k6:2.4.0
        Type tooling: tsx 4.23.15, @types/node 24.19.4, @types/express 5.0.6, @types/supertest 7.2.1
        Containers: Docker Engine 29.7.2 with Docker Compose 5.3.1
        Registry verification on 2026-12-05: every npm version above resolves; the postgres:16.16-alpine, redis:7.4.12-alpine, and grafana/k6:2.4.0 tags exist; and the Docker Engine 29.7.2 and Compose 5.3.1 releases exist
        BullMQ 6.7.12 is available and remains pinned
        Node.js 24.23.0 is the latest Node 24 LTS patch, and npm 11.21.3 is the version bundled with it
        The Node major remains 24 (Krypton); moving to the Node 26 LTS major is a stack change and is not part of this patch update
        package.json uses exact versions with no ^ or ~ ranges; package-lock.json is committed
        Changing any pinned version requires updating this table and the lockfile in the same change

    D36 : Process layout
        src/main.ts is the only application entrypoint; it starts the API, the worker, or both
        PROCESS_ROLE selects the role: api, worker, or all
        all is the default so local dev and a single-container deployment run both
        Production may run the same build twice with PROCESS_ROLE=api and PROCESS_ROLE=worker
        The worker keeps the BullMQ concurrency from D32 (WORKER_CONCURRENCY, default 5)
        No second entrypoint or process manager is added

    D37 : npm scripts
        dev: tsx watch src/main.ts
        build: prisma generate && tsc -p tsconfig.json
        start: node dist/main.js
        test: vitest run
        migrate: prisma migrate deploy
        migrate:dev: prisma migrate dev
        provision: tsx src/cli/provision.ts
        provision:prod: node dist/cli/provision.js
        demo: tsx src/cli/demo.ts
        verify-webhook: tsx src/cli/verify-webhook.ts
        Exact commands
            npm run dev
            npm run build && npm start
            npm test
            npm run migrate
            npm run migrate:dev -- --name <migration-name>
            npm run provision
            npm run build && npm run provision:prod
            npm run demo -- --url <receiver-url>
            npm run verify-webhook -- --self-test
            npm run verify-webhook -- --secret-file <path> --timestamp <unix-seconds> --signature <hex> --body-file <path>
        The five required scripts are dev, start, test, migrate, and provision
        demo is the M1.9 end-to-end demonstration script
        verify-webhook is the M3.4 captured-request verifier
        test starts no app process; integration tests connect to PostgreSQL and Redis from Compose (D22)
        k6 is invoked directly with the Docker image in M6.2; no npm script wraps it
        Dev dependencies include tsx, Vitest, Supertest, and the Prisma CLI; the compiled start path uses normal dependencies only
