# Engineering Decisions — v1

## 1 : Status

    Current status
        Proposed for M0 review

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
        Use a random 12-byte IV, a 16-byte authentication tag, and secret_key_version
        Decrypt only in the worker
        Validate at startup that SECRET_ENCRYPTION_KEY decodes to exactly 32 bytes
        Sign with the UTF-8 bytes of the complete returned secret, including the prefix
        v1 has no dual-secret rotation
        Rotation immediately replaces the previous secret, so the receiver must be updated before the next delivery attempt
        Protects database dumps and backups
        Trade-off: the master key is a single env secret and its rotation requires re-encrypting every stored secret in v1

## 3 : Stack and Authentication

    D5 : Stack
        Node.js LTS + TypeScript, Express, Prisma + Prisma Migrate, PostgreSQL 16, Redis 7, BullMQ, Zod, Pino, Vitest + Supertest, k6, Docker Compose
        Familiar tools keep effort on the hard parts: queueing, retries, signatures, and SSRF
        Prisma owns schema and migrations; no second migration tool

    D6 : Auth transport
        User-facing routes use Authorization: Bearer <user-key>
        API-key management uses X-Bootstrap-Key: <bootstrap-key>
        The bootstrap key is env-only, never stored in the database, and authorizes only /api/v1/api-keys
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
        Other 4xx responses and rejected redirects are terminal failures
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
        Resolve DNS and block loopback, private, link-local, and unspecified IPv4/IPv6 addresses
        Reject redirects (3xx is a failure) in v1
        Removes the redirect re-check race and is safer for v1
        Targets that rely on redirects must use their final URL

    D15 : Queue reliability
        The database is the source of truth
        Commit event and deliveries, then enqueue
        If enqueue fails, ingestion still returns 202
        A sweeper re-enqueues pending/retrying deliveries older than 60 seconds with no active BullMQ job
        Transactional outbox is deferred
        The sweeper is simple and recovers both enqueue failures and lost jobs
        Duplicate jobs are possible; delivery is at-least-once and receivers deduplicate by event ID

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
        Use 500 for internal errors
        No stack traces in responses
        One contract for the API, tests, and Postman
        Internal details stay in logs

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
        Do not set a numeric pass/fail threshold in v1 acceptance
        Report results with the environment
        Thresholds are deferred
        Shows measured behavior without inventing an SLA the docs do not define

    D22 : Testing
        Use Vitest + Supertest
        Unit-test pure logic
        Integration-test against real PostgreSQL and Redis from Compose
        API-test routes, auth, and ownership
        Do not mock the database for integration tests
        Catches schema and queue integration bugs
        Slightly slower suite is acceptable

    D23 : Deployment
        Defer the target to M6
        Choose a Docker-friendly host that runs the API, worker, PostgreSQL, and Redis
        Document secrets and migration steps in the README
        Avoids locking the plan before the demo
        The Compose stack remains the deployment contract

## 7 : Master Encryption Key Rotation

    D4 : SECRET_ENCRYPTION_KEY
        Rotate SECRET_ENCRYPTION_KEY through an offline re-encryption procedure
        Stop the API and worker
        Decrypt every endpoint secret with the old key
        Re-encrypt it with the new key
        Increment secret_key_version
        Restart with the new key
        Verify the migrated ciphertexts before discarding the old key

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
        Deferred to Post-v1
        Reason: k6 still records metrics; no SLA is defined

    Per-route roles and API key scopes
        Deferred to v2
        Reason: v1 only needs owner-scoped user keys and the bootstrap admin key
