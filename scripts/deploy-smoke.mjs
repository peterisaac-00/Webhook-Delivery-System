#!/usr/bin/env node
/**
 * M6.3 deployment smoke test.
 *
 * Proves a deployed (or locally built) API works end to end:
 *   1. Authenticate with a user API key.
 *   2. Create an endpoint whose signing secret is returned once.
 *   3. Ingest an event and wait for the worker to reach a terminal state.
 *   4. Check the recorded attempt.
 *   5. When the receiver is webhook.site, confirm the request arrived, the raw
 *      payload is byte-exact, and the HMAC signature verifies.
 *   6. Soft-delete the temporary endpoint unless --keep is set.
 *
 * No dependencies: Node 24 built-in fetch and crypto only.
 *
 * Usage:
 *   node scripts/deploy-smoke.mjs --base-url https://api.example.com --api-key whk_...
 *   node scripts/deploy-smoke.mjs --base-url http://localhost:3000 --api-key whk_... --allow-http
 *
 * Options:
 *   --base-url <url>        Public API origin (https unless --allow-http).
 *   --api-key <key>         User API key used as Authorization: Bearer.
 *   --receiver-url <url>    Existing public HTTPS receiver. Defaults to a new
 *                           webhook.site token created by this script.
 *   --receiver-token <id>   webhook.site token id when the receiver URL is a
 *                           webhook.site URL without the token in its path.
 *   --timeout-seconds <n>   Delivery wait before failing (default 60).
 *   --allow-http            Permit plain http base/receiver URLs (local only).
 *   --keep                  Keep the temporary endpoint instead of soft-deleting.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { parseArgs } from "node:util";

const SIGNATURE_TOLERANCE_SECONDS = 300;
const RECEIVER_WAIT_MS = 20_000;
const WEBHOOK_SITE = "https://webhook.site";

const USAGE = `Usage:
  node scripts/deploy-smoke.mjs --base-url <url> --api-key <key> [options]

Options:
  --base-url <url>        Public API origin (https unless --allow-http).
  --api-key <key>         User API key used as Authorization: Bearer.
  --receiver-url <url>    Existing public HTTPS receiver. Defaults to a new
                          webhook.site token created by this script.
  --receiver-token <id>   webhook.site token id for receiver verification.
  --timeout-seconds <n>   Delivery wait before failing (default 60).
  --allow-http            Permit plain http URLs (local testing only).
  --keep                  Keep the temporary endpoint.
  -h, --help              Show this help.`;

function fail(message) {
  throw new Error(message);
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function parseOptions(argv) {
  let parsed;

  try {
    parsed = parseArgs({
      args: argv,
      options: {
        "base-url": { type: "string" },
        "api-key": { type: "string" },
        "receiver-url": { type: "string" },
        "receiver-token": { type: "string" },
        "timeout-seconds": { type: "string" },
        "allow-http": { type: "boolean" },
        keep: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : "Invalid arguments");
  }

  if (parsed.values.help === true) {
    return { help: true };
  }

  const baseUrl = parsed.values["base-url"]?.trim().replace(/\/+$/, "");
  const apiKey = parsed.values["api-key"]?.trim();
  const allowHttp = parsed.values["allow-http"] === true;

  if (!baseUrl) fail("--base-url is required");
  if (!apiKey) fail("--api-key is required");

  let base;

  try {
    base = new URL(baseUrl);
  } catch {
    fail("--base-url must be a valid absolute URL");
  }

  if (base.protocol !== "https:" && !(allowHttp && base.protocol === "http:")) {
    fail("--base-url must use https (or pass --allow-http for local testing)");
  }

  const timeoutSeconds = Number(parsed.values["timeout-seconds"] ?? 60);

  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1) {
    fail("--timeout-seconds must be a positive integer");
  }

  const receiverUrl = parsed.values["receiver-url"]?.trim() || undefined;

  if (receiverUrl !== undefined) {
    let receiver;

    try {
      receiver = new URL(receiverUrl);
    } catch {
      fail("--receiver-url must be a valid absolute URL");
    }

    if (receiver.protocol !== "https:" && !(allowHttp && receiver.protocol === "http:")) {
      fail("--receiver-url must use https (or pass --allow-http for local testing)");
    }
  }

  return {
    help: false,
    baseUrl,
    apiKey,
    allowHttp,
    keep: parsed.values.keep === true,
    timeoutSeconds,
    receiverUrl,
    receiverToken: parsed.values["receiver-token"]?.trim() || undefined,
  };
}

function headerValue(request, name) {
  const value = request.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function safeEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  if (left.length !== right.length) return false;

  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function describeError(payload) {
  if (payload?.error?.code) {
    return `${payload.error.code}: ${payload.error.message}`;
  }
  return JSON.stringify(payload);
}

async function createReceiver(receiverUrl, receiverToken) {
  if (receiverUrl !== undefined) {
    const parsed = new URL(receiverUrl);
    let token = receiverToken;

    if (token === undefined && parsed.hostname === "webhook.site") {
      const segment = parsed.pathname.split("/").filter(Boolean)[0];
      token = segment === "" ? undefined : segment;
    }

    return { url: receiverUrl, token, created: false };
  }

  const response = await fetch(`${WEBHOOK_SITE}/token`, { method: "POST" });

  if (!response.ok) {
    fail(`Could not create a webhook.site token: HTTP ${response.status}`);
  }

  const token = await response.json();

  if (typeof token?.uuid !== "string") {
    fail("webhook.site did not return a token id");
  }

  return {
    url: `${WEBHOOK_SITE}/${token.uuid}`,
    token: token.uuid,
    created: true,
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));

  if (options.help) {
    console.log(USAGE);
    return;
  }

  const { baseUrl, apiKey, timeoutSeconds } = options;
  const request = async (path, { method = "GET", body } = {}) => {
    const headers = { Authorization: `Bearer ${apiKey}` };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const response = await fetch(`${baseUrl}${path}`, { method, headers, body });
    const text = await response.text();
    let json;

    try {
      json = text === "" ? undefined : JSON.parse(text);
    } catch {
      json = undefined;
    }

    return { status: response.status, text, json };
  };

  const expect = (result, expectedStatus, label) => {
    if (result.status !== expectedStatus) {
      fail(
        `${label} returned HTTP ${result.status}: ${
          result.json === undefined ? result.text : describeError(result.json)
        }`,
      );
    }
  };

  const receiver = await createReceiver(options.receiverUrl, options.receiverToken);
  const eventType = `deploy.smoke.${randomUUID().slice(0, 8)}`;
  const payloadRaw = `{"source":"deploy-smoke","sent_at":"${new Date().toISOString()}","note":"raw payload bytes preserved"}`;

  console.log(`Base URL:  ${baseUrl}`);
  console.log(`Receiver:  ${receiver.url}`);

  let endpointId;
  let passed = false;

  try {
    const health = await request("/api/v1/endpoints?limit=1");
    expect(health, 200, "Endpoint list (authentication check)");

    const created = await request("/api/v1/endpoints", {
      method: "POST",
      body: JSON.stringify({ url: receiver.url, event_types: [eventType] }),
    });
    expect(created, 201, "Endpoint create");

    endpointId = created.json.id;
    const signingSecret = created.json.signing_secret;

    if (typeof endpointId !== "string" || typeof signingSecret !== "string") {
      fail("Endpoint create did not return an id and signing_secret");
    }

    const ingested = await request("/api/v1/events", {
      method: "POST",
      body: `{"type":"${eventType}","payload":${payloadRaw}}`,
    });
    expect(ingested, 202, "Event ingestion");

    const eventId = ingested.json.event_id;

    if (typeof eventId !== "string") {
      fail("Event ingestion did not return an event_id");
    }

    if (ingested.json.delivery_count !== 1) {
      fail(`Expected delivery_count 1, got ${ingested.json.delivery_count}`);
    }

    const deadline = Date.now() + timeoutSeconds * 1000;
    let delivery;

    while (Date.now() < deadline) {
      const list = await request("/api/v1/deliveries?limit=20");
      expect(list, 200, "Delivery list");
      delivery = list.json.data.find((item) => item.event_id === eventId);

      if (delivery !== undefined && (delivery.status === "success" || delivery.status === "failed")) {
        break;
      }

      await sleep(1_000);
    }

    if (delivery === undefined) {
      fail(`No delivery appeared for event ${eventId} within ${timeoutSeconds}s`);
    }

    if (delivery.status !== "success") {
      const attempts = await request(`/api/v1/deliveries/${delivery.id}/attempts`);
      fail(
        `Delivery ${delivery.id} ended as ${delivery.status} after ${delivery.attempt_count} attempt(s): ${
          attempts.json === undefined ? attempts.text : JSON.stringify(attempts.json.data)
        }`,
      );
    }

    const attempts = await request(`/api/v1/deliveries/${delivery.id}/attempts`);
    expect(attempts, 200, "Delivery attempts");

    const firstAttempt = attempts.json.data.find((item) => item.attempt_number === 1);

    if (firstAttempt === undefined) {
      fail("Delivery has no attempt number 1");
    }

    if (firstAttempt.status_code !== 200 || firstAttempt.classification !== "success") {
      fail(
        `Attempt 1 was HTTP ${firstAttempt.status_code} (${firstAttempt.classification})`,
      );
    }

    console.log(`Event:     ${eventId}`);
    console.log(`Delivery:  ${delivery.id} (success, attempt 1 HTTP 200)`);

    if (receiver.token === undefined) {
      console.log("Receiver:  request verification skipped (not a webhook.site URL)");
    } else {
      const receiverDeadline = Date.now() + RECEIVER_WAIT_MS;
      let received;

      while (Date.now() < receiverDeadline) {
        const response = await fetch(
          `${WEBHOOK_SITE}/token/${receiver.token}/requests?sorting=newest`,
        );

        if (!response.ok) {
          fail(`webhook.site request list returned HTTP ${response.status}`);
        }

        const body = await response.json();
        received = body.data?.find(
          (item) => headerValue(item, "x-webhook-event-id") === eventId,
        );

        if (received !== undefined) {
          break;
        }

        await sleep(1_000);
      }

      if (received === undefined) {
        fail(`webhook.site did not record event ${eventId} within ${RECEIVER_WAIT_MS / 1000}s`);
      }

      if (received.method !== "POST") {
        fail(`Receiver saw ${received.method}, expected POST`);
      }

      const contentType = headerValue(received, "content-type");

      if (contentType !== "application/json") {
        fail(`Receiver saw content-type ${contentType ?? "(missing)"}, expected application/json`);
      }

      if (received.content !== payloadRaw) {
        fail(
          `Receiver payload differs from the ingested raw payload.\n  sent:     ${payloadRaw}\n  received: ${received.content}`,
        );
      }

      const timestamp = Number(headerValue(received, "x-webhook-timestamp"));
      const signature = headerValue(received, "x-webhook-signature");

      if (!Number.isInteger(timestamp)) {
        fail("Receiver saw a missing or invalid X-Webhook-Timestamp");
      }

      if (Math.abs(Date.now() / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
        fail("Receiver timestamp is outside the documented 300-second tolerance");
      }

      const expectedSignature = createHmac("sha256", Buffer.from(signingSecret, "utf8"))
        .update(`${timestamp}.`, "utf8")
        .update(received.content, "utf8")
        .digest("hex");

      if (!safeEqualHex(expectedSignature, signature)) {
        fail("Receiver signature does not match HMAC-SHA256(secret, timestamp + '.' + body)");
      }

      console.log("Receiver:  POST application/json, byte-exact payload, valid HMAC signature");
    }

    passed = true;
  } finally {
    if (endpointId !== undefined && !options.keep) {
      const deleted = await request(`/api/v1/endpoints/${endpointId}`, { method: "DELETE" });

      if (deleted.status !== 204) {
        console.warn(
          `Cleanup: endpoint ${endpointId} returned HTTP ${deleted.status} on delete`,
        );
      } else {
        console.log(`Cleanup:   soft-deleted endpoint ${endpointId}`);
      }
    }
  }

  if (passed) {
    console.log("SMOKE TEST PASSED");
  }
}

main().catch((error) => {
  console.error(`SMOKE TEST FAILED: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
