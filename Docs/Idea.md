
## Glossary

    Endpoint        -- The destination URL to which a webhook is sent
    Ingestion API   -- The address that receives events into the system (POST /api/v1/events)
    Event           -- A single occurrence received by the system and delivered to endpoints
    Delivery        -- The process of sending one event to one endpoint
    Attempt         -- A single delivery execution; it normally makes one HTTP request, and a delivery-time validation failure records the attempt without an HTTP request

The idea behind the Webhook Delivery System project:
It's an HTTP request system that sends a request when a specific order arrives. For example, if an online store has one system,
and a shipping company has a different system,
how do we link the two so that when an order arrives, the shipping company can receive it immediately? This is where the system comes in.
The system acts as an intermediary; as soon as an order arrives, it sends an automatic notification via the URL that an order has been received.

## Things you want to include in the project
## 1 : "Ingestion API" -- The address that receives events into your system (POST /api/v1/events)
## 2 : "Message Queue"    -- A queue stores events that need to be sent, decoupling the receipt of events from the process of delivering them
## 3 : "Workers"          -- Background processes responsible for taking events from the queue and sending them to the target servers
## 4 : "Retry Mechanism"  -- Resend events that failed to be delivered with exponential backoff and a fixed timeout, according to a specific policy
## 5 : "Dead Letter Queue"-- A destination for events that have exhausted all retry attempts, represented by the failed delivery status instead of a separate table, ensuring they aren't lost and remain available for review or manual resending
## 6 : "Webhook Signatures" -- A way to verify that a webhook originated from a trusted source and that its content has not been tampered with, using HMAC-SHA256 over the payload and a timestamp to prevent replay attacks

These are the essential components I’ll use to build the v1 of the project; v1 is backend-only, so the dashboard is deferred to v2, and I won’t be adding any other features for now