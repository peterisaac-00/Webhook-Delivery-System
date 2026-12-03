## 1 : Languages ​​used
    Frontend "React"
        Deferred to v2. v1 is backend-only because the core value of the project is the delivery system, not a dashboard

    Backend "Nodejs"
        I chose Node because of its non-blocking I/O, which is ideal for an I/O-intensive workload with many HTTP requests, because the V8 engine uses JIT (Just-In-Time) compilation, and because it has the largest community and software library ecosystem in the world

    Database "PostgreSQL"
        I chose PostgreSQL because of its reliable ACID transactions, which are very important for my project, and its JSONB support for event payloads

## 2 : The tools we use in this project
    docker
    postman
    redis
    bullmq
    k6 
    

## 3 : Database Design

    Users
        Stores user account information. In v1 users are provisioned out of band because there is no dashboard or login

    Endpoints
        Stores the destination URLs where webhook events will be delivered
        Each endpoint stores a server-generated signing secret, an is_active flag, and a list of subscribed event_types
        The secret is generated in the format whsec_<base64url(32 random bytes)>, returned only once at creation or rotation, and encrypted at rest with AES-256-GCM and its secret_key_version

    Events
        Stores the webhook events received by the system, including their payload, event type, and the user who owns them
        Each event has a unique persistent event ID so receivers can deduplicate at-least-once deliveries

    Deliveries
        Tracks the delivery process of each event to its target endpoint and stores its current status: pending, success, retrying, or failed
        A failed delivery after all retries is the Dead Letter Queue, so no separate table is needed

    Delivery Attempts
        Stores every delivery attempt, including the HTTP response, status code, error message, and attempt number

    API Keys
        Stores user API keys used to authenticate user-facing requests, including event ingestion. In v1 these are the only credentials accepted by user data routes

## 4 : Database Relationships

    Users -> Endpoints
        One user can have multiple endpoints

    Users -> Events
        One user can have multiple events

    Users -> API Keys
        One user can have multiple API keys

    Endpoints -> Deliveries
        One endpoint can have multiple deliveries

    Events -> Deliveries
        One event can have multiple deliveries

    Deliveries -> Delivery Attempts
        One delivery can have multiple delivery attempts

## 5 : API Routes

    Authentication
        User API keys authenticate user-facing routes and are not used to log in
        User API keys authorize event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry, restricted to resources owned by the authenticated user
        The bootstrap key authorizes only /api/v1/api-keys and cannot access user data routes
        Registration, login, and logout are deferred to v2 with the dashboard, so v1 only needs API keys
        Users and their first API key are provisioned out of band in v1

    Ingestion API
        POST /api/v1/events

    Endpoints Management
        POST /api/v1/endpoints
        GET /api/v1/endpoints
        GET /api/v1/endpoints/:id
        PATCH /api/v1/endpoints/:id
        DELETE /api/v1/endpoints/:id
        POST /api/v1/endpoints/:id/rotate-secret

    Events Management
        GET /api/v1/events
        GET /api/v1/events/:id

    Deliveries Management
        GET /api/v1/deliveries
        GET /api/v1/deliveries/:id
        POST /api/v1/deliveries/:id/retry

    Delivery Attempts
        GET /api/v1/deliveries/:id/attempts

    API Keys Management
        POST /api/v1/api-keys
        GET /api/v1/api-keys
        DELETE /api/v1/api-keys/:id
        Bootstrap key only; POST must specify the target user_id

## 6 : Delivery & Retry Policy

    Delivery Guarantee
        At-least-once delivery, which means an event can be delivered more than once
        Every event has a unique persistent event ID, sent in an X-Webhook-Event-Id header, so the receiver can deduplicate

    Delivery Execution
        A worker atomically claims a delivery in PostgreSQL before sending, so concurrent workers and duplicate queue jobs cannot execute the same delivery at the same time
        Attempt numbers are assigned from the database, not from BullMQ's job attempt counter

    Retry Policy
        Maximum of 5 attempts per delivery
        Exponential backoff between attempts: 1s, 2s, 4s, 8s, with jitter
        Timeout of 10 seconds for each HTTP request

## 7 : Security

    Signature
        HMAC-SHA256 over the raw payload and a timestamp, sent in an X-Webhook-Signature header with the timestamp in an X-Webhook-Timestamp header, to verify the sender and prevent replay attacks
        The HMAC key is the UTF-8 bytes of the complete returned signing secret, including the whsec_ prefix

    SSRF Protection
        User-provided endpoint URLs must not resolve to loopback, private, link-local, or unspecified IPv4/IPv6 addresses; every A and AAAA record is checked
        The worker connects to a validated IP address while preserving the original hostname for the HTTP Host header and TLS SNI, so a second DNS answer cannot redirect the request
        Redirects are not followed in v1; any 3xx response is a terminal failure and is never retried

    Signing Secrets
        Server-generated per endpoint; returned exactly once on create and once on rotation; never returned by GET, list, or normal PATCH
        Stored encrypted with AES-256-GCM using a random 12-byte IV and a 16-byte authentication tag; SECRET_ENCRYPTION_KEY must decode to exactly 32 bytes at startup
        Runtime decryption is worker-only; the API encrypts on create and rotate but never decrypts
        Master key rotation uses an offline re-encryption procedure with the API and worker stopped and is documented in decisions.md (D4a)

    API Keys
        User API keys authorize event ingestion, endpoint CRUD, event reads, delivery reads, delivery-attempt reads, and manual retry, restricted to the authenticated user's resources
        User API keys are not used for login in v1
        The bootstrap key authorizes only /api/v1/api-keys and cannot access user data routes

## 8 : Local Development & Testing

    Docker
        Used to run the project services in isolated containers

    Docker Compose
        Used to manage and run multiple containers together

    Postman
        Used for manually testing API routes and HTTP requests

    Redis
        Used as the backing store for the BullMQ queue

    BullMQ
        Used as the queue library for reliable background job processing and retries

    k6
        Used for load testing and performance testing

## 9 : Testing Strategy

    Unit Testing
        Testing individual functions and components

    Integration Testing
        Testing communication between the backend, database, and queue

    API Testing
        Testing HTTP requests, responses, validation, and authentication

    Retry Testing
        Testing automatic retries, exponential backoff, and the 10-second timeout when the target server fails

    Failure Testing
        Simulating network failures, timeouts, and unavailable target servers

    Security Testing
        Testing SSRF protection against internal addresses and signature verification against tampered or replayed payloads

    Load Testing
        Testing system performance under high request volumes

