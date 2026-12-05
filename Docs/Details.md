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

    Scope and Roles
        Rate limits
        Payload size limits

    Delivery
        Request and response schemas for the Ingestion API
        The HTTP method and content type for deliveries

    Retry and Failure
        The maximum elapsed time before a delivery is considered failed
        Retry behavior for validation or SSRF failures
        Alerting and monitoring

    Security
        TLS or HTTPS requirements
        API key rotation
        Exact error response for a rejected endpoint URL
        Input validation rules
        Audit logging

    Performance
        Maximum concurrency
        Resource limits for the Docker environment

## Rules

    No Assumptions
        Do not invent any business rules or technical decisions that are not explicitly stated in the documentation

    Ask Before Implementing
        If any information is missing or contradictory, you must ask for clarification before proceeding with implementation

    Documentation Compliance
        All implementation must align with the project files; any proposed changes must first be reviewed with me
