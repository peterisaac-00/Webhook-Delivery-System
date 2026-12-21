## 1 : Project Scope

    In Scope
        Backend-only v1 of a webhook delivery system that receives events and delivers them to destination endpoints
        Event ingestion through POST /api/v1/events, authenticated with user API keys
        PostgreSQL storage for users, endpoints, events, deliveries, delivery attempts, and API keys
        Redis-backed BullMQ queue and background workers for delivery processing
        Automatic retries with exponential backoff and a fixed per-request timeout
        Delivery status tracking with pending, success, retrying, and failed states
        Dead Letter Queue represented by the failed delivery status instead of a separate table
        HMAC-SHA256 webhook signatures with a timestamp
        SSRF protection for user-provided endpoint URLs
        API routes for endpoint, event, delivery, attempt, and API key management
        Local development and testing with Docker, Docker Compose, Postman, and k6

    Out of Scope
        React frontend and dashboard, deferred to v2
        Registration, login, and logout, deferred to v2 with the dashboard
        Any feature not listed in the v1 components because v1 is limited to the documented components

## 2 : User Roles

    User
        Owns endpoints, events, and API keys through one-to-many relationships
        Is provisioned out of band in v1 because there is no registration or login
        Can have multiple endpoints, events, and API keys

    API Client
        Authenticates user-facing requests with a user API key
        Manages endpoints, ingests events, reads events, deliveries, and attempts, and retries failed deliveries
        Is restricted to resources owned by the authenticated user
        Does not use API keys to log in

    Admin
        Manages API keys with the separate bootstrap key
        API key management is the only admin permission documented for v1
        Cannot access user data routes

    Receiver
        External system at a destination endpoint, not a system user
        Verifies the HMAC-SHA256 signature using the complete returned signing secret, including the whsec_ prefix
        Deduplicates deliveries with the event ID

## 3 : Functional Requirements

    Authentication and API Keys
        User API keys authenticate event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry
        User API keys are not used for login
        Users and their first API key are provisioned out of band in v1
        API key management is admin-only through a separate bootstrap key
        The bootstrap key authorizes only /api/v1/api-keys and cannot access user data routes
        POST /api/v1/api-keys creates an API key and must specify the target user_id
        GET /api/v1/api-keys lists API keys
        DELETE /api/v1/api-keys/:id deletes an API key
        Registration, login, and logout are deferred to v2

    Event Ingestion
        POST /api/v1/events receives an event through the Ingestion API
        The event is stored with a unique persistent event ID, payload, event type, and owning user derived from the authenticated user API key
        The event is queued for delivery through the message queue
        The event can be retrieved with GET /api/v1/events and GET /api/v1/events/:id
        Event reads are restricted to resources owned by the authenticated user
        Request and response schemas are not documented

    Endpoint Management
        POST /api/v1/endpoints creates an endpoint
        GET /api/v1/endpoints lists endpoints
        GET /api/v1/endpoints/:id retrieves an endpoint
        PATCH /api/v1/endpoints/:id updates an endpoint
        DELETE /api/v1/endpoints/:id deletes an endpoint
        POST /api/v1/endpoints/:id/rotate-secret rotates the signing secret
        Each endpoint stores a destination URL, a server-generated signing secret, an is_active flag, and subscribed event_types
        The secret is returned exactly once on create and exactly once after rotation, and is never returned by GET, list, or normal PATCH
        Client-supplied secret fields are rejected on create and update
        Endpoints belong to users and endpoint routes are restricted to the authenticated owner
        User-provided endpoint URLs must pass the documented SSRF checks

    Delivery Tracking
        GET /api/v1/deliveries lists deliveries
        GET /api/v1/deliveries/:id retrieves a delivery
        A delivery tracks an event's delivery to a target endpoint
        Delivery status is pending, success, retrying, or failed
        GET /api/v1/deliveries/:id/attempts lists delivery attempts
        Each attempt stores the HTTP response, status code, error message, and attempt number
        Delivery and attempt reads are restricted to resources owned by the authenticated user through their event and endpoint

    Manual Retry
        POST /api/v1/deliveries/:id/retry manually resends a delivery
        Only failed deliveries are eligible
        Manual retry verifies ownership of the original delivery, event, and endpoint

    Queue and Workers
        Events are placed in a Redis-backed BullMQ queue
        Background workers take events from the queue
        Workers send HTTP requests to target endpoints
        BullMQ provides reliable background job processing and retries

    Signing and Deduplication
        Deliveries include a unique persistent event ID in X-Webhook-Event-Id
        Deliveries include an HMAC-SHA256 signature in X-Webhook-Signature
        Deliveries include the timestamp used for signing in X-Webhook-Timestamp
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix
        Receivers use the event ID to deduplicate at-least-once deliveries

## 4 : Business Rules

    Ownership
        A user can have multiple endpoints
        A user can have multiple events
        A user can have multiple API keys
        An endpoint belongs to one user
        An event belongs to one user
        A user API key belongs to one user
        A delivery and its attempts are owned through their event and endpoint
        The owning user is derived from the authenticated user API key, never from a user-supplied user_id
        User-facing request bodies must not contain a user_id

    Authentication
        Event ingestion requires a user API key
        User API keys are not used for login
        API key management is admin-only through a separate bootstrap key
        The bootstrap key cannot access user data routes
        Missing or invalid credentials return 401
        A valid credential type used on an unauthorized route returns 403
        Resources not owned by the authenticated user return 404
        Users and their first API key are provisioned out of band in v1

    Endpoint Rules
        Each endpoint requires a destination URL, an is_active flag, and subscribed event_types
        The server generates the endpoint signing secret in the format whsec_<base64url(32 random bytes)>
        Client-supplied secret fields are rejected on create and update
        The secret is returned exactly once on create and once after rotation, and is never returned by GET, list, or normal PATCH
        V1 rotation immediately replaces the previous secret, so the receiver must be updated before the next delivery attempt
        Runtime decryption is worker-only: the API encrypts on create and rotate but never decrypts; offline master-key rotation is a separate procedure with the API and worker stopped (D4a)
        User-provided endpoint URLs must not resolve to loopback, private, link-local, or unspecified addresses
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried

    Event and Delivery Rules
        Each event has a unique persistent event ID, payload, event type, and owning user
        An event can have multiple deliveries
        An endpoint can have multiple deliveries
        A delivery can have multiple attempts
        A delivery has one of four statuses: pending, success, retrying, or failed
        A failed delivery after all retries is the Dead Letter Queue, so no separate table exists
        Delivery is at-least-once, so the same event can be delivered more than once

    Retry Rules
        A delivery is attempted at most 5 times
        Backoff waits are 1s, 2s, 4s, and 8s with jitter
        Each HTTP request has a 10-second timeout
        A delivery that exhausts retries is marked failed and remains available for review or manual resending

    Security Rules
        Deliveries are signed with HMAC-SHA256 over the raw payload and a timestamp
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix
        Endpoint signing secrets are encrypted at rest with AES-256-GCM and are never returned by GET, list, or normal PATCH
        Receivers deduplicate by the persistent event ID
        SSRF protection applies to user-provided endpoint URLs
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried

## 5 : Event Lifecycle

    Ingestion
        The event producer sends POST /api/v1/events with a user API key
        The Ingestion API receives the event

    Persistence
        The event is stored with a unique persistent event ID, payload, event type, and owning user

    Queueing
        The event is placed in the Redis-backed BullMQ queue for delivery

    Delivery Record
        A delivery links the event to a target endpoint
        One event can have multiple deliveries

    Delivery Attempt
        A worker takes the event from the queue
        The worker sends an HTTP request to the endpoint URL
        The request includes X-Webhook-Event-Id, X-Webhook-Signature, and X-Webhook-Timestamp
        The request has a 10-second timeout covering DNS, connect, TLS, upload, and response body read
        The attempt is recorded with the HTTP response, status code, error message, and attempt number
        The stored response body is capped at 4,096 bytes while reading; the rest is discarded and never buffered

    Delivery Outcome
        The delivery status is pending, success, retrying, or failed
        A failed attempt follows the retry policy
        A delivery with success status ends the lifecycle for that delivery

    Retry
        Failed deliveries are retried up to 5 attempts
        Backoff waits are 1s, 2s, 4s, and 8s with jitter

    Exhaustion
        A delivery that exhausts all retries is marked failed
        The failed status is the Dead Letter Queue, so no separate table exists
        The event remains available for review or manual resending through POST /api/v1/deliveries/:id/retry

    Receiver Handling
        The receiver verifies the HMAC-SHA256 signature
        The receiver checks the timestamp
        The receiver deduplicates at-least-once deliveries by event ID

## 6 : Delivery Logic

    Queue Consumption
        Events are queued in Redis-backed BullMQ
        Background workers take events from the queue

    Target Selection
        Endpoints store a list of subscribed event_types
        Endpoints also store an is_active flag
        Fan-out targets active endpoints owned by the event's user whose event_types list contains the event type

    HTTP Request
        The worker sends an HTTP request to the endpoint URL
        The request carries the event payload
        The request includes X-Webhook-Event-Id, X-Webhook-Signature, and X-Webhook-Timestamp
        Each request has a 10-second timeout covering DNS, connect, TLS, upload, and response body read

    Signature
        The signature is HMAC-SHA256 over the raw payload and the timestamp
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix

    Attempt Recording
        Every attempt stores the HTTP response, status code, error message, and attempt number
        The stored response body is capped at 4,096 bytes while reading; the rest is discarded and never buffered
        The delivery status is pending, success, retrying, or failed

    At-Least-Once Delivery
        The system guarantees at-least-once delivery
        The same event can be delivered more than once
        The persistent event ID lets the receiver deduplicate

    Manual Retry
        POST /api/v1/deliveries/:id/retry resends a delivery
        Only failed deliveries are eligible
        Manual retry verifies ownership of the original delivery, event, and endpoint

## 7 : Retry Policy

    Retry Conditions
        A delivery is retried when it fails to be delivered
        Documented failure testing covers network failures, timeouts, and unavailable target servers
        2xx is success
        408, 425, 429, 5xx, network errors, and timeouts are retryable
        Other 4xx responses are terminal failures
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried

    Attempt Limit
        A delivery is attempted at most 5 times

    Backoff
        Waits between attempts are 1s, 2s, 4s, and 8s
        Full jitter is applied

    Timeout
        Each HTTP request has a 10-second timeout covering DNS, connect, TLS, upload, and response body read

    Exhaustion
        A delivery that exhausts all retries is marked failed
        The failed status is the Dead Letter Queue
        No separate DLQ table is used
        The failed delivery remains available for review or manual resending

    Manual Retry
        POST /api/v1/deliveries/:id/retry resends a delivery manually
        Manual retry creates a new delivery row with a fresh 5-attempt cycle

## 8 : Failure Handling

    Attempt Failure
        Every delivery attempt stores the HTTP response, status code, error message, and attempt number
        Network failures, timeouts, and unavailable target servers are documented failure scenarios

    Delivery Failure
        A failed attempt follows the retry policy
        A delivery that exhausts retries is marked failed
        The failed status is the Dead Letter Queue
        No separate DLQ table is used
        Failed deliveries remain available for review or manual resending

    Timeout
        Each HTTP request times out after 10 seconds

    Manual Recovery
        GET /api/v1/deliveries and GET /api/v1/deliveries/:id expose delivery status
        GET /api/v1/deliveries/:id/attempts exposes attempt history
        POST /api/v1/deliveries/:id/retry resends a delivery

    SSRF Rejection
        User-provided endpoint URLs must not resolve to loopback, private, link-local, or unspecified addresses
        Every A and AAAA record is checked; any blocked record rejects the URL
        The worker connects to a validated IP address while keeping the original hostname for the HTTP Host header and TLS SNI
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        A rejected URL returns 400 with code ssrf_blocked (D31); a delivery-time blocked address records an attempt with status_code null and error_code ssrf_blocked, then marks the delivery failed without retry

    Duplicate Delivery
        At-least-once delivery means duplicates are possible
        The receiver deduplicates with the persistent event ID

    Signature Failure
        The receiver verifies the HMAC-SHA256 signature and timestamp
        The receiver tolerance is 300 seconds

## 9 : Security Requirements

    Authentication
        User API keys authenticate event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry
        User API keys are not used for login
        Registration, login, and logout are deferred to v2
        API key management is admin-only through a separate bootstrap key
        The bootstrap key authorizes only /api/v1/api-keys and cannot access user data routes
        Users and their first API key are provisioned out of band in v1

    Webhook Signatures
        Every delivery is signed with HMAC-SHA256
        The signature covers the raw payload and a timestamp
        The signature is sent in X-Webhook-Signature
        The timestamp is sent in X-Webhook-Timestamp
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix
        The timestamp prevents replay attacks

    Secret Encryption
        Signing secrets are encrypted at rest with AES-256-GCM
        In the API and worker runtime, only the worker decrypts a stored secret for delivery signing; the API encrypts on create and rotate but never decrypts
        Offline SECRET_ENCRYPTION_KEY rotation is a separate maintenance procedure run with the API and worker stopped; its one-off tool is the only other decryptor (D4a)

    Deduplication
        Every event has a unique persistent event ID
        The event ID is sent in X-Webhook-Event-Id
        Receivers deduplicate at-least-once deliveries with the event ID

    SSRF Protection
        User-provided endpoint URLs must not resolve to loopback addresses (localhost, 127.0.0.0/8, ::1)
        Private ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7) are blocked
        Link-local addresses (169.254.0.0/16, fe80::/10) are blocked
        Unspecified addresses (0.0.0.0, ::) are blocked, including IPv4-mapped IPv6 forms
        All A and AAAA records are checked; any blocked record rejects the URL
        The delivery connection is pinned to a validated address while the original hostname is kept for the HTTP Host header and TLS SNI
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried

    Scope Reduction
        v1 has no frontend or dashboard
        v1 has no registration, login, or logout

## 10 : Performance Requirements

    Load Testing
        The system is load-tested with k6
        The documented target is performance under high request volumes

    Architecture Expectations
        Node non-blocking I/O is chosen for an I/O-intensive workload with many HTTP requests
        Redis-backed BullMQ performs background job processing
        PostgreSQL provides ACID transactions and JSONB storage for payloads

## 11 : Acceptance Criteria

    Scope
        v1 is backend-only
        No React frontend or dashboard is part of v1
        Registration, login, and logout are not part of v1
        Users and their first API key are provisioned out of band

    Authentication and API Keys
        Ingestion through POST /api/v1/events requires a user API key
        User API keys authorize event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry
        User API keys are not accepted as a login mechanism
        API key management is admin-only through a separate bootstrap key
        The bootstrap key authorizes only /api/v1/api-keys and cannot access user data routes
        Missing or invalid credentials return 401, a valid credential type on an unauthorized route returns 403, and non-owned resources return 404
        POST /api/v1/api-keys creates a key and must specify the target user_id
        GET /api/v1/api-keys lists keys
        DELETE /api/v1/api-keys/:id deletes a key

    Event Ingestion
        POST /api/v1/events accepts an authenticated event
        The event is stored with a unique persistent event ID, payload, event type, and owning user
        The event is available through GET /api/v1/events and GET /api/v1/events/:id
        The event is queued for delivery

    Endpoint Management
        POST, GET, GET :id, PATCH, DELETE, and POST :id/rotate-secret routes under /api/v1/endpoints are available
        Each endpoint stores a destination URL, a server-generated signing secret, is_active flag, and subscribed event_types
        The secret is returned exactly once on create and exactly once after rotation, and is never returned by GET, list, or normal PATCH
        Client-supplied secret fields are rejected on create and update
        Endpoints belong to a user
        User-provided endpoint URLs pass the documented SSRF checks

    Delivery Tracking
        GET /api/v1/deliveries and GET /api/v1/deliveries/:id expose delivery status
        Delivery status is one of pending, success, retrying, or failed
        GET /api/v1/deliveries/:id/attempts exposes attempt records
        Each attempt records the HTTP response, status code, error message, and attempt number
        Delivery and attempt reads are restricted to resources owned by the authenticated user through their event and endpoint

    Retry and DLQ
        A failed delivery is retried up to 5 attempts
        Backoff waits are 1s, 2s, 4s, and 8s with jitter
        Each request has a 10-second timeout covering DNS, connect, TLS, upload, and response body read
        Concurrent workers do not execute the same delivery at the same time while a claim is live, and attempt numbers are unique per delivery; a crashed worker can still cause an at-least-once duplicate after lease expiry
        A delivery that exhausts retries has failed status
        The failed status is the Dead Letter Queue and no separate table is used
        POST /api/v1/deliveries/:id/retry manually resends a delivery
        Manual retry verifies ownership of the original delivery, event, and endpoint

    Signatures and Deduplication
        Every delivery includes X-Webhook-Event-Id, X-Webhook-Signature, and X-Webhook-Timestamp
        The signature is HMAC-SHA256 over the raw payload and timestamp
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix
        The event ID is persistent so receivers can deduplicate at-least-once deliveries

    Security
        User API keys authenticate all user data routes and are restricted to the authenticated user's resources
        API key management is admin-only through a separate bootstrap key, which cannot access user data routes
        SSRF protection blocks loopback, private, link-local, and unspecified addresses
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried
        Signatures use the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix

    Queue and Workers
        Events are queued in Redis-backed BullMQ
        Background workers take events from the queue
        Workers send HTTP requests to target endpoints
        Every attempt is recorded

    Testing
        Unit testing covers individual functions and components
        Integration testing covers the backend, database, and queue
        API testing covers requests, responses, validation, and authentication
        Retry testing covers automatic retries, backoff, and the 10-second timeout
        Failure testing covers network failures, timeouts, and unavailable target servers
        Security testing covers SSRF protection and signature verification against tampered or replayed payloads
        Load testing covers high request volumes with k6

    Performance
        A k6 load test is run under high request volumes
        v1 defines no numeric k6 thresholds and no numeric pass/fail gate; k6 records throughput, p95/p99 latency, and error rate with environment details

## Open Questions

The following previously open questions have been resolved by official decisions and removed from this list. Their solutions are recorded in `Docs/decisions.md`:

- Payload size limits → D29
- Input validation rules → D29
- Request and response schemas for the Ingestion API → D28
- The HTTP method and content type for deliveries → D25
- The maximum elapsed time before a delivery is considered failed → D26
- Retry behavior for validation or SSRF failures → D27
- TLS or HTTPS requirements → D30
- API key rotation → D24
- Exact error response for a rejected endpoint URL → D31
- Maximum concurrency → D32

The topic-by-topic resolution map is in `Docs/decisions.md` §9 "Open Questions Resolution Map". The questions below remain explicitly deferred in `Docs/decisions.md` §8 (D33) and are not answered for v1.

    Scope and Roles
        Rate limits

    Retry and Failure
        Alerting and monitoring

    Security
        Audit logging

    Performance
        Resource limits for the Docker environment

## Rules

    No Assumptions
        Do not invent any business rules or technical decisions that are not explicitly stated in the documentation

    Ask Before Implementing
        If any information is missing or contradictory, you must ask for clarification before proceeding with implementation

    Documentation Compliance
        All implementation must align with the project files; any proposed changes must first be reviewed with me

---

# Webhook Delivery Console — Product Context (v2)

## Platform

web

## Stack

React 19 + TypeScript + Vite, React Router, TanStack Query, hand-written CSS tokens (no UI kit), Vitest + Testing Library. Chosen for the v2 dashboard and approved by the user; dev traffic reaches the API through the Vite `/api` proxy to `http://localhost:3000`.

## Users

Developers and operators of the webhook delivery backend who own endpoints and need to inspect delivery traffic, debug failed deliveries, and manage endpoint configuration from a browser. They already have a user API key (`whk_...`) from `npm run provision` and usually sit at a desk next to the API, logs, or their own receiver code. The backend's bootstrap admin key remains an operator concern outside this first dashboard.

## Product Purpose

Give a human-readable operational surface over the existing v1 webhook delivery API: connect with a user API key, see delivery health, manage endpoints (create, edit, toggle, rotate signing secret once, soft delete), send events, browse events and payloads, inspect deliveries and every attempt, and manually retry failed deliveries. Success means a user can complete those tasks without curl or Postman, and every state matches the backend contract exactly.

## Positioning

A focused dispatch ledger over a real delivery pipeline: raw attempt history, status truth, and endpoint signing-secret handling (shown once) are first-class, not hidden behind marketing charts. The frontend adds no backend features and invents no data.

## Operating Context

- Local development: backend (`PROCESS_ROLE=all npm run dev`) on `http://localhost:3000`, frontend on Vite dev server (`http://localhost:5173`) with `/api` proxied.
- Deployed backend: Railway public API URL (`https://webhook-delivery-system-production-1685a583.up.railway.app`), configurable with `VITE_API_BASE_URL`; same-origin deployment/proxy recommended because the API sends no CORS headers.
- Authentication: paste user API key `whk_...`; kept in `sessionStorage` for the browser tab session and sent as `Authorization: Bearer <key>`.
- Backend error contract: `{ "error": { "code", "message", "details" } }`, with `details.issues` for validation failures.
- Lists use offset pagination: default `limit=20`, max `100`, ordered `created_at DESC, id DESC`, envelope `{ data, pagination: { limit, offset, total } }`.

## Capabilities and Constraints

Confirmed backend routes used:

- `POST /api/v1/events`, `GET /api/v1/events`, `GET /api/v1/events/:id`
- `GET /api/v1/endpoints`, `POST /api/v1/endpoints`, `GET /api/v1/endpoints/:id`, `PATCH /api/v1/endpoints/:id`, `DELETE /api/v1/endpoints/:id`, `POST /api/v1/endpoints/:id/rotate-secret`
- `GET /api/v1/deliveries` (only filter: `status`), `GET /api/v1/deliveries/:id`, `GET /api/v1/deliveries/:id/attempts`, `POST /api/v1/deliveries/:id/retry`

Constraints and known backend limits the UI must respect:

- No registration, login, logout, or `/users` listing in v1/v2 scope; bootstrap API-key administration stays out of this dashboard.
- Endpoint URLs must be absolute https URLs (plain http only if backend `ALLOW_INSECURE_HTTP=true`), no embedded credentials or fragments, max 2,048 chars; SSRF-blocked targets return `ssrf_blocked`.
- `event_types`: trimmed, de-duplicated, max 50 entries, each 1–100 chars; empty list means the endpoint subscribes to nothing.
- Event `type`: trimmed, 1–100 chars, case-sensitive; `payload`: JSON object or array, max 1 MiB body.
- Signing secret (`whsec_...`) is returned only on create and rotate-secret; never from reads. Show once with copy affordance.
- Delivery statuses: `pending`, `retrying`, `success`, `failed`; max 5 attempts. Manual retry is only for `failed` deliveries and creates a new delivery row.
- No realtime feed: poll delivery lists/details while deliveries are `pending` or `retrying`.
- Attempt response bodies are capped at 4,096 bytes by the backend.
- `GET /api/v1/deliveries` cannot filter by event or endpoint; show links by ID instead.

## Brand Commitments

Existing product name: Webhook Delivery System. No existing visual assets or brand system; v2 establishes the dashboard's visual system in the design specification below in this file.

## Evidence on Hand

- Backend source and contract: `BackEnd/src/http/`, `BackEnd/src/deliveries/`, `BackEnd/src/endpoints/`.
- API documentation: `README.md`, `Docs/decisions.md`, `Postman/webhook-delivery-system.postman_collection.json`.
- Live API: `https://webhook-delivery-system-production-1685a583.up.railway.app`.
- No production data or real user content is available to the frontend repo; the UI ships with empty states, not invented data.

## Product Principles

1. Show the truth from the API: statuses, attempt history, IDs, and errors map directly to backend records.
2. Operate first: dense, scannable tables and inline forms; no decorative dashboard filler.
3. Secrets are shown once and guarded: create/rotate secrets get a deliberate copy moment and a clear warning.
4. Failures explain themselves: surface `error.message` and field-level issues with a recovery path.
5. No silent state: poll in-flight deliveries, show loading skeletons, empty states that teach the next action.

## Accessibility & Inclusion

Target WCAG 2.2 AA for the dashboard: keyboard-operable controls, visible focus rings, semantic landmarks, labelled inputs, status not conveyed by color alone (chips include text), dialogs use native `<dialog>` semantics, prefers-reduced-motion respected.

---

# Webhook Delivery Console — Design Specification (F0)

Status: **Approved by owner** (F0 gate passed; F1 started).
Product truth: `Docs/Details.md` (Product Context above).
Phase plan: `Docs/Phase.md`.

---

## 1. Direction contract

**THESIS** — An operations dispatch ledger for webhook traffic: every screen shows what was sent, where it went, and what happened next, with real status and attempt history instead of decorative dashboard charts.

**OWN-WORLD** — Cool paper-grey canvas (`#f2f4f7`) under crisp white ledger panels; a deep ink-navy sidebar (`#111a2b`) anchors navigation; warm ember (`#c2410c`) is reserved for primary actions, active navigation, focus, and links; semantic status tokens (emerald, amber, crimson, slate) appear only on real delivery state. Tables are dense with 1 px hairlines and no outer card shadows beyond a restrained panel edge; IDs, timestamps in tables, and JSON use a data mono face.

**STORY** — The operator connects with a user API key, reads delivery health at a glance, manages endpoints (including one-time signing secrets), sends a test event, and investigates or retries deliveries attempt by attempt.

**FIRST VIEWPORT** — Persistent 248 px ink-navy sidebar with brand mark and four nav items (Overview, Endpoints, Events, Deliveries); main canvas opens with the "Overview" heading plus two actions ("Send event" primary, "New endpoint" secondary), then a two-column operational grid: Recent deliveries ledger table (left, wider) and Delivery health panel with a stacked status bar, status counts, and workspace totals (right).

**FORM** — Operate mode, code-led. Owner-selected direction: `seed: none (pinned)` — "Dispatch ledger", "Sidebar + dense tables", "Calm, precise ops tool". No concept roll or comp round was run; this surface uses the owner-pinned direction.

**FINISH** — "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance." For this repository, the durable design record lives in this file (`Docs/Details.md`), and all markdown stays inside `Docs/`.

---

## 2. Physical scene

A developer at a desk in daylight, browser open beside their editor, logs, or receiver code, scanning delivery traffic and debugging a failed webhook. Light theme is the default because the scene is daytime desk work; the ink sidebar gives strong wayfinding without turning the whole screen into a dark terminal costume.

---

## 3. Design tokens

### 3.1 Color

| Token | Value | Role |
|-------|-------|------|
| `--ink-950` | `#0d1320` | Dialog backdrop base |
| `--ink-900` | `#111a2b` | Sidebar background |
| `--ink-800` | `#18233a` | Sidebar cards / elevated dark surfaces |
| `--sidebar-text` | `#e9eef7` | Sidebar primary text |
| `--sidebar-muted` | `#93a3bd` | Sidebar secondary text |
| `--sidebar-border` | `rgba(255,255,255,0.08)` | Sidebar dividers |
| `--canvas` | `#f2f4f7` | Main page background |
| `--surface` | `#ffffff` | Panels, inputs, dialogs |
| `--surface-2` | `#f8fafc` | Table headers, subtle fills |
| `--border` | `#dce2eb` | Panel and table hairlines |
| `--border-strong` | `#c3ccda` | Input borders, stronger dividers |
| `--text` | `#172033` | Primary text |
| `--text-2` | `#445067` | Secondary text |
| `--text-3` | `#5f6c82` | Muted labels and metadata (≥ 4.5:1 on white) |
| `--accent` | `#c2410c` | Primary buttons, active nav, links, focus ring |
| `--accent-hover` | `#9a3412` | Primary button hover |
| `--accent-soft` | `#fff2e9` | Active nav tint, selection |
| `--accent-border` | `#f6c9ad` | Accent-tinted borders |

Semantic status colors (used for badges, health bar segments, attempt classification):

| State | Text | Background | Border |
|-------|------|------------|--------|
| Success | `#0b7355` | `#e7f6f0` | `#b8e2d2` |
| Retrying / Retryable | `#9a5a07` | `#fdf3df` | `#f0d59a` |
| Failed / Terminal | `#b3261e` | `#fdecea` | `#f3c1bc` |
| Pending | `#45536b` | `#edf0f5` | `#cfd7e3` |

Color strategy: **Restrained** — tinted neutrals plus one ember accent. Status colors are never decorative and always paired with a text label and dot. No gradient text, no glass/blur decoration, no one-sided accent bars.

### 3.2 Typography

- Sans: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`
- Mono (IDs, JSON, payload previews, response bodies, URLs): `"Cascadia Code", "Cascadia Mono", "JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace`
- Base body: 15 px / 1.5; tables and compact UI 14 px; labels and badges 12–13 px.
- Scale: page title 24 px / 700 / tracking −0.02em; panel title 15 px / 700; section/empty title 16 px / 650; body 14–15 px; micro labels 12 px / 600 uppercase tracking 0.06em only for table column headers and field labels.
- Numerals: tabular (`font-variant-numeric: tabular-nums`) for counts, attempts, timestamps.
- No display font pairing; product UI uses one workhorse sans plus mono for machine data.

### 3.3 Spacing, shape, elevation

- Spacing base 4 px; common steps 4, 8, 10, 12, 14, 16, 20, 24, 32, 40.
- Radii: inputs/buttons 8 px (small 7 px), panels 14 px, dialogs 16 px, connect card 18 px, pills/chips 999 px.
- Panel elevation: 1 px `--border` plus `0 1px 2px rgba(16,24,40,0.05)`; dialogs: `0 12px 32px -8px rgba(16,24,40,0.18), 0 2px 6px rgba(16,24,40,0.06)`. No hard-offset shadows, no colored halos.
- Content max-width 1440 px, side padding `clamp(16px, 3vw, 40px)`, bottom padding 56 px.

### 3.4 Motion

- Transitions 150–200 ms ease-out on color, border, background, and dialog entrance; button active nudges 1 px.
- State motion only: pulsing dot on `pending`/`retrying` badges, spinner inside loading buttons and link-less async actions, dialog fade/scale-in.
- No page-load choreography, no decorative animation. `prefers-reduced-motion: reduce` disables pulses, spins (slows/stops), and transitions.

### 3.5 Browser surfaces

- `::selection` uses accent tint with ink text; `caret-color: var(--accent)`; themed thin scrollbars via `scrollbar-color`; global `:focus-visible` 2 px accent outline with 2 px offset; light focus ring on dark sidebar.

---

## 4. Layout and navigation

### 4.1 Application shell (authenticated)

- Desktop (`>= 960px`): CSS grid `248px minmax(0, 1fr)`. Sticky full-height ink sidebar with:
  - brand: ember rounded mark with activity-line icon + "Webhook Delivery" / "Console" wordmark;
  - primary nav: Overview (`/`), Endpoints (`/endpoints`), Events (`/events`), Deliveries (`/deliveries`);
  - active nav: `rgba(194,65,12,0.16)` tinted rounded row with warm icon/text;
  - sidebar footer: connection card (green status dot, "Connected", API target host or `/api` proxy label) and "Disconnect key" ghost button.
- Main: `<main id="main-content">` with a skip link before the sidebar; page content inside `.content`.
- Mobile (`< 960px`): sidebar becomes a sticky top bar: brand + compact Disconnect button on the first row, horizontally scrollable nav row below; sidebar footer hidden; content padding reduced; tables scroll horizontally inside a bordered wrap.
- 404 route inside the layout; unknown paths outside auth redirect to `/connect`.

### 4.2 Page structure

Every page: `PageHeader` (h1 + one-line description + action buttons on the right, wrapping on mobile), optional inline create/edit panel, then the main panel. Headings always have more space above than below (24 px page-header bottom margin, panel title padding 16–20 px).

---

## 5. Component vocabulary

| Component | Spec |
|-----------|------|
| Button | Height 36 px (md) / 30 px (sm), radius 8/7 px, gap 8 px, 14/13 px semibold; variants: primary ember fill white text, secondary white with strong border, ghost transparent, danger crimson fill; disabled opacity 0.55; loading shows animated spinner and disables. Links styled as buttons use the same classes. |
| Icon button | 32×32 px, radius 7 px, 1 px transparent border; hover tint; danger hover crimson tint; used for row actions, copy-compact, dialog close. All have `aria-label` + `title`. |
| Field | Label 13 px semibold `--text-2`; input/textarea 38 px min-height, radius 8 px, 1 px `--border-strong`; focus accent border + 3 px soft ring; error border crimson + 13 px message below; hint text 12.5 px `--text-3`; textarea mono 13 px / 1.55 for JSON; invalid state sets `aria-invalid`. |
| Toggle | 44×24 px target, 18 px knob, off neutral / on ember; `role="switch"`, `aria-checked`, visible text label beside it (Active/Inactive). |
| Panel | White surface, 1 px border, 14 px radius, compact shadow; header with title + optional description and action; flush variant for tables/lists; body padding 18–20 px. |
| Table | 14 px rows, 12 px uppercase column headers on `--surface-2`, 12–14 px cell padding, row hover tint, 1 px row dividers, last row no divider; horizontal scroll wrap on narrow screens, labelled as a keyboard-focusable region; row links underlined on hover/focus; IDs rendered as short mono links + compact copy button; timestamps as relative text with full datetime in `title`. |
| Status badge | Pill, 12 px semibold, tinted background + border, 6 px dot + text label; live `pending`/`retrying` dots pulse. Attempt classification uses the same pill vocabulary. |
| Chip | Event-type pill, 12 px, neutral surface-2 fill, 1 px border, max 3 visible + "+N" overflow chip with full list tooltip. |
| Callout | Tinted row with leading icon and 1 px border: success (emerald), info (slate/blue-neutral), warning (amber). Used for send-event result, retry result, receiver verification note. No toasts. |
| Error banner | Crimson-tinted full-border panel with leading warning icon, bold title, message line (includes backend `details.issues`), optional retry button. `role="alert"`. |
| Empty state | Centered icon tile, title, one teaching sentence, optional primary action. No illustrations. |
| Skeleton | Neutral shimmer blocks (1.4 s) used for loading tables/panels; no centered spinners inside content areas. |
| Dialog | Native `<dialog>` (backdrop click + Escape close), max width 480 px, radius 16 px, header with title and close icon, description, body, right-aligned actions. Reserved for one-time secrets and destructive confirmations. |
| Copy button | Ghost sm with copy/check icon for full labels; 24 px icon-only for compact table/ID use; `aria-live` status announces "Copied to clipboard". Clipboard write failure does not claim success. |
| Pagination | Row below tables: "Showing X–Y of Z" left, Previous/Next buttons right, disabled at ends; hidden when total is 0. |

---

## 6. Screen specifications

### 6.1 Connect (`/connect`)

- Standalone canvas-centered card, max 460 px, white surface, 18 px radius, raised shadow; brand mark + name at top.
- Title "Connect to your workspace"; explanation references `npm run provision` and the `whk_` prefix.
- Password-style input with key icon, show/hide eye action, placeholder `whk_...`, no autocomplete, autoFocus; hint says key is kept in this tab's session and sent as `Authorization: Bearer`.
- Full-width primary "Connect" button with "Checking key…" loading state; validates via `GET /api/v1/endpoints?limit=1`.
- Errors: `401` → "That API key was not accepted. Check the key and try again."; `403` → bootstrap-key explanation; network/other → API message; all shown in an ErrorBanner above the form.
- Footer shows current API target and a note about the Vite `/api` proxy / `VITE_API_BASE_URL`.
- If already connected, redirects to the originally requested route or `/`.

### 6.2 Overview (`/`)

- Header with "Send event" (→ `/events?new=1`) and "New endpoint" (→ `/endpoints?new=1`).
- Left column: Recent deliveries panel (last 7; status, delivery short ID + event short ID, attempts `n / 5`, updated) and Recent events panel (last 5; type, payload preview, relative time). Each has "View all".
- Right column: Delivery health panel — stacked proportion bar of actual status counts, legend rows linking to `/deliveries?status=<status>` with badge + count, total deliveries line; Workspace panel — endpoints total, events total, deliveries total rows + note that counts come from pagination totals.
- Stats fetched as five `limit=1` delivery queries (all + four statuses); polls every 5 s while pending/retrying; recent deliveries polls every 4 s while any in flight; endpoints/events totals loaded without polling.
- Loading skeletons per panel; per-panel error banners with retry; empty states with next-step actions.

### 6.3 Endpoints (`/endpoints`)

- Header action toggles an inline "New endpoint" panel. Create form: URL, comma-separated event types, active toggle; client validation mirrors backend URL/event-type bounds; server errors shown as banner + field messages (including `ssrf_blocked` message).
- On create success: form closes, list refreshes, one-time signing-secret dialog opens with secret code block, copy button, warning "Copy this now. It is shown once and cannot be retrieved later.", Done button.
- Table: URL (monospace, truncated with tooltip), event-type chips, Active/Inactive toggle switch (PATCH `is_active`), updated time, icon actions Edit / Rotate secret / Delete.
- Edit opens an in-place form row with URL, event types, active; Save/Cancel; invalidates list on success.
- Rotate secret opens confirmation dialog explaining immediate replacement; on confirm, secret dialog shows the new secret once.
- Delete opens danger confirmation dialog explaining immediate stop and retained history; success removes row from list and steps back a page if it was the last row on a non-first page.
- Pagination 20 per page; loading skeleton, empty state, error retry.

### 6.4 Events (`/events`, `/events/:id`)

- Header action toggles inline "Send an event" panel. Form: type input (1–100 chars), JSON payload textarea with mono font, "Use sample" link filling sample type/payload when empty, hint about raw-byte signing and 1 MiB cap; client validation for type, valid JSON, object/array; server issues mapped to fields + banner.
- On `202`: success callout shows event ID with copy, delivery count, explanatory note when count is `0`, and links "Open event" / "View deliveries". Events, deliveries, and delivery-stats queries invalidate.
- Event log table: type (link), short ID + copy, payload preview (trimmed, tooltip full), received time; pagination.
- Event detail page: back link, mono type heading, metadata panel (full event ID + copy, type, received absolute time), Payload panel with copy JSON and pretty-printed block, and receiver verification callout (`X-Webhook-Event-Id`, signature, `whsec_` prefix, dedupe guidance) with link to deliveries.

### 6.5 Deliveries (`/deliveries`, `/deliveries/:id`)

- Status filter tabs (All, Pending, Retrying, Success, Failed) with `aria-pressed`; filter stored in URL `?status=`; changing filter resets pagination.
- Table: status badge, delivery short ID + copy (link to detail), event short ID (link), endpoint short ID, attempts `n / 5`, updated time; pagination.
- Poll every 3 s while the selected filter or any row is pending/retrying. Empty state differs for filtered vs unfiltered; filtered empty offers "Clear filter".
- Detail page: back link, title "Delivery" + status badge, contextual description (auto-refresh while in flight), primary "Retry delivery" button only when `failed` (direct action with loading state — no confirmation because it creates a new row and preserves the original).
- Retry result: success callout with link to new delivery ID, noting the original remains for audit; conflict/other errors shown in an error banner.
- Left: Attempts timeline (newest first): attempt number + classification badge + relative time; "HTTP nnn" or "No HTTP response"; error text when present; response body in scrollable pre (only when body is non-null, styled "(empty)" for empty string). Empty state explains queued work and polling. Poll attempts with the delivery every 2.5 s while in flight.
- Right: Summary meta rows (delivery ID copy, event link + copy, endpoint ID, attempts n/5, created, updated); Event panel (type link, relative time, pretty payload max-height 220 px, errors handled); Endpoint panel (URL, Active/Inactive text; a `404` from soft-deleted endpoints shows a calm "deleted or unavailable" note instead of an error).
- Missing/foreign delivery renders a 404 empty state with link back.

### 6.6 Not found

- Panel with empty state icon, "This route does not exist", action back to overview.

---

## 7. States and feedback rules

- Every data surface has loading (skeleton), empty (teaching + action), error (banner + retry), and real-content states.
- Every interactive control has default, hover, focus-visible, active, and disabled states; async buttons add loading.
- Errors name the problem and recovery in product language; backend validation issues are appended to the message and mapped onto matching fields (`url`, `event_types`, `type`, `payload`).
- Success feedback is inline (callouts/secret dialogs/list refresh), not transient toasts.
- Secret values are only rendered inside the one-time dialog; never placed in list rows, URLs, or logs.

## 8. Accessibility

- WCAG 2.2 AA target: body text and placeholders ≥ 4.5:1, large text/icons ≥ 3:1.
- Semantic landmarks (`aside`, `nav`, `main`), skip link, one `h1` per page, labelled form controls, `aria-describedby` for hints/errors, `aria-invalid` on invalid fields.
- Native `<dialog>` with `aria-labelledby`, Escape/backdrop close; `role="alert"` for error banners; `aria-live` for copy confirmations.
- Status never conveyed by color alone (dot + text label). Live status also has pulse animation, disabled under reduced motion.
- Keyboard reachability for all controls; focus-visible rings on light and dark surfaces; horizontally scrollable tables are named regions that can receive keyboard focus and scroll without trapping focus. Long response bodies are keyboard-scrollable.
- Switches expose `role="switch"` and `aria-checked` with a 44×24 px interactive target. Connection errors are associated with the API-key input through `aria-invalid` and `aria-describedby`.
- Motion is disabled/reduced by `prefers-reduced-motion: reduce`, including the loading spinner, state pulse, transitions, and dialog entrance.

## 9. Technical decisions resolved in F0

| Topic | Resolution |
|-------|------------|
| Stack | React 19 + TypeScript 7 + Vite 8, React Router 7, TanStack Query 5, lucide-react icons, hand-written CSS tokens; Vitest 5 + Testing Library. Versions pinned in `FrontEnd/package.json`. |
| API coverage | All 13 user routes used by the dashboard (endpoints 6, events 3, deliveries 4). The 3 bootstrap `/api-keys` routes are excluded. |
| API base | Relative `/api` by default; Vite dev proxy target `http://localhost:3000` (overridable via `VITE_API_PROXY_TARGET`). Optional absolute `VITE_API_BASE_URL` for builds whose backend allows CORS (not required, no CORS changes in backend). |
| Key storage | `sessionStorage` key `wds.dashboard.apiKey`; global `401` event clears session/cache and returns to `/connect`; connect validates against list endpoints before storing. |
| Error parsing | D18 envelope `{ error: { code, message, details } }`; `details.issues` extracted to field issues; network failures become `ApiError` with `network_error` code; status `403` gets a dedicated connect message. |
| Polling | Overview stats 5 s (in flight), recent deliveries 4 s (in flight), deliveries list 3 s (in flight), delivery detail + attempts 2.5 s (in flight); TanStack Query `refetchInterval` stops when terminal. |
| Dialogs | Only for signing-secret reveal and rotate/delete confirmations; create/edit/send forms are inline panels/rows. |
| Secret handling | Shown only on create/rotate response, `break-all` mono block, copy button, "shown once" warning; dismissed state drops the value from component state. |
| Pagination | Backend offset pagination, 20 per page (`limit=20`); `keepPreviousData` retains prior rows during page fetch; deleting last row on a page steps back one page. |
| Styling approach | Single hand-written stylesheet with CSS custom properties; no Tailwind/UI kit; system sans + mono stacks (no network font dependency). |
| Admin API keys | Excluded from UI (bootstrap-only, requires user UUID; no `/users` list route). |
| IDs/links | Short 8-char IDs displayed with full UUID in title/copy; event detail link on event IDs; endpoint IDs display as short mono text on delivery detail (no endpoint detail route in UI). |

## 10. F0 review checklist

- [x] Direction ("Dispatch ledger", sidebar + dense tables, calm precise ops tool) matches intent.
- [x] Palette, typography, spacing, and component vocabulary approved.
- [x] Screen behaviors, states, and polling choices approved.
- [x] Technical decisions in §9 approved.
- [x] No additional design references or anti-references were added; owner approved as written before F1 started.

## 11. Frontend local setup, verification, and limitations

- Prerequisites: Node.js 24 (`>=24 <25`), npm, and Docker Compose for the full local stack. Follow the repository-root `README.md` Quick start to start PostgreSQL/Redis, configure the backend, run migrations, provision a `whk_...` user key, and start API + worker.
- From `FrontEnd/`, run `npm ci` and `npm run dev`. Vite serves the dashboard at `http://localhost:5173` and proxies `/api` to `http://localhost:3000` by default. Set `VITE_API_PROXY_TARGET` in `FrontEnd/.env` only when the local backend is elsewhere.
- `VITE_API_BASE_URL` is optional and defaults to relative `/api`. Use an absolute API origin only when that backend explicitly permits the dashboard origin with CORS; the current backend does not send CORS headers. For deployment, serve the dashboard and proxy `/api` same-origin rather than assuming Vite's development proxy exists in production.
- Frontend checks, from `FrontEnd/`: `npm test` (Vitest), `npm run typecheck` (TypeScript), and `npm run build` (typecheck plus production bundle).
- Connection is by pasting an existing user API key; it is kept in the current tab's `sessionStorage`. There is no registration, password login, logout/session service, user administration, or bootstrap API-key administration UI. Bootstrap keys are not dashboard credentials.
- The frontend makes no backend CORS or route changes. Real event/delivery behavior requires the API, PostgreSQL, Redis, worker, and a public HTTPS receiver that passes SSRF validation; mocked UI tests do not substitute for that end-to-end check.
