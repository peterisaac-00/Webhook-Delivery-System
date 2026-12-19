import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

import { loadConfig } from "../BackEnd/dist/config/env.js";
import { createLogger } from "../BackEnd/dist/logging/logger.js";
import { provisionUserWithApiKey } from "../BackEnd/dist/provisioning/provision-user.js";
import { startRuntime } from "../BackEnd/dist/runtime.js";
import { classifyAddress } from "../BackEnd/dist/security/ssrf.js";

// M6.2 load-test stack harness.
//
// It starts the real API and worker (PROCESS_ROLE=all) from the compiled
// BackEnd, points one endpoint at a temporary loopback receiver, and exposes a
// small control server so k6 can measure both ingestion and queue drain.
//
// The production SSRF validator stays untouched: this harness injects the same
// narrow test seam used by the integration tests and only permits the exact
// loopback address of its own temporary receiver. No production code or
// environment variable disables SSRF validation.

try {
  loadEnvFile(fileURLToPath(new URL("../BackEnd/.env", import.meta.url)));
} catch {
  // .env is optional; the operator may supply environment variables directly.
}

const EVENT_TYPE = process.env.LOAD_EVENT_TYPE?.trim() || "load.test";
const API_PORT = process.env.LOAD_API_PORT?.trim() || "3000";
const CONTROL_PORT = Number(process.env.LOAD_CONTROL_PORT?.trim() || "3100");
const CONTROL_HOST = process.env.LOAD_CONTROL_HOST?.trim() || "0.0.0.0";

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address());
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function closeServer(server) {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

const receiver = {
  requests: 0,
  accepted: 0,
  rejected: 0,
  missingHeaders: 0,
  uniqueEventIds: new Set(),
  firstRequestAt: null,
  lastRequestAt: null,
};

function resetReceiverStats() {
  receiver.requests = 0;
  receiver.accepted = 0;
  receiver.rejected = 0;
  receiver.missingHeaders = 0;
  receiver.uniqueEventIds.clear();
  receiver.firstRequestAt = null;
  receiver.lastRequestAt = null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Minimal loopback webhook receiver. It accepts every well-formed delivery
 * immediately with 200 so queue drain reflects the system under test rather
 * than receiver latency, while still recording header/signature shape.
 */
function createReceiverServer() {
  return createServer((request, response) => {
    const now = Date.now();
    receiver.requests += 1;
    receiver.firstRequestAt ??= now;
    receiver.lastRequestAt = now;

    request.resume();
    request.on("end", () => {
      const eventId = String(request.headers["x-webhook-event-id"] ?? "");
      const timestamp = String(request.headers["x-webhook-timestamp"] ?? "");
      const signature = String(request.headers["x-webhook-signature"] ?? "");
      const validHeaders =
        request.method === "POST" &&
        request.url === "/webhook" &&
        UUID_PATTERN.test(eventId) &&
        /^[0-9]+$/.test(timestamp) &&
        SIGNATURE_PATTERN.test(signature);

      if (!validHeaders) {
        receiver.missingHeaders += 1;
        receiver.rejected += 1;
        response.writeHead(400, { "Content-Type": "text/plain" });
        response.end("invalid delivery headers");
        return;
      }

      receiver.uniqueEventIds.add(eventId);
      receiver.accepted += 1;
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("ok");
    });
  });
}

function jsonResponse(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(payload)),
  });
  response.end(payload);
}

async function main() {
  const receiverServer = createReceiverServer();
  const receiverAddress = await listen(receiverServer, 0, "127.0.0.1");
  const receiverUrl = `http://127.0.0.1:${receiverAddress.port}/webhook`;

  const config = loadConfig({
    ...process.env,
    PROCESS_ROLE: "all",
    ALLOW_INSECURE_HTTP: "true",
    PORT: API_PORT,
  });
  const logger = createLogger();

  // The only permissive address is this harness's exact loopback receiver.
  const runtime = await startRuntime(config, {
    logger,
    ssrf: {
      classifyAddress: (address) =>
        address === receiverAddress.address ? null : classifyAddress(address),
    },
  });

  if (runtime.server === undefined || runtime.worker === undefined) {
    throw new Error("PROCESS_ROLE=all must start both the API and the worker");
  }

  const prisma = runtime.server.prisma;
  const apiBaseUrl = `http://127.0.0.1:${runtime.server.port}`;

  try {
    const provisioned = await provisionUserWithApiKey(prisma, {
      email: `load-${randomUUID()}@load.test`,
      name: "Load Test",
    });
    const authorization = `Bearer ${provisioned.plaintextApiKey}`;

    const endpointResponse = await fetch(`${apiBaseUrl}/api/v1/endpoints`, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: receiverUrl,
        event_types: [EVENT_TYPE],
      }),
    });

    if (!endpointResponse.ok) {
      throw new Error(
        `endpoint creation failed with ${endpointResponse.status}: ${await endpointResponse.text()}`,
      );
    }

    const endpoint = await endpointResponse.json();

    let runStartedAt = new Date();

    async function buildStats() {
      const [eventAggregate, deliveryGroups, deliveryAggregate, attempts] =
        await Promise.all([
          prisma.event.aggregate({
            where: { userId: provisioned.user.id, createdAt: { gte: runStartedAt } },
            _count: { _all: true },
            _min: { createdAt: true },
            _max: { createdAt: true },
          }),
          prisma.delivery.groupBy({
            by: ["status"],
            where: { endpointId: endpoint.id, createdAt: { gte: runStartedAt } },
            _count: { _all: true },
          }),
          prisma.delivery.aggregate({
            where: { endpointId: endpoint.id, createdAt: { gte: runStartedAt } },
            _count: { _all: true },
            _min: { createdAt: true, updatedAt: true },
            _max: { createdAt: true, updatedAt: true },
          }),
          prisma.deliveryAttempt.count({
            where: {
              delivery: {
                endpointId: endpoint.id,
                createdAt: { gte: runStartedAt },
              },
            },
          }),
        ]);

      const statuses = { pending: 0, success: 0, retrying: 0, failed: 0 };
      let deliveryTotal = 0;

      for (const group of deliveryGroups) {
        statuses[group.status] = group._count._all;
        deliveryTotal += group._count._all;
      }

      const firstEventAt = eventAggregate._min.createdAt;
      const lastEventAt = eventAggregate._max.createdAt;
      const lastDeliveryUpdatedAt = deliveryAggregate._max.updatedAt;

      const postIngestionDrainMs =
        lastEventAt !== null && lastDeliveryUpdatedAt !== null
          ? Math.max(0, lastDeliveryUpdatedAt.getTime() - lastEventAt.getTime())
          : null;
      const totalPipelineMs =
        firstEventAt !== null && lastDeliveryUpdatedAt !== null
          ? Math.max(
              0,
              lastDeliveryUpdatedAt.getTime() - firstEventAt.getTime(),
            )
          : null;

      return {
        endpoint_id: endpoint.id,
        event_type: EVENT_TYPE,
        run_started_at: runStartedAt.toISOString(),
        receiver: {
          url: receiverUrl,
          requests: receiver.requests,
          accepted: receiver.accepted,
          rejected: receiver.rejected,
          unique_event_ids: receiver.uniqueEventIds.size,
          missing_headers: receiver.missingHeaders,
          first_request_at: receiver.firstRequestAt,
          last_request_at: receiver.lastRequestAt,
        },
        events: {
          total: eventAggregate._count._all,
          first_created_at: firstEventAt?.toISOString() ?? null,
          last_created_at: lastEventAt?.toISOString() ?? null,
        },
        deliveries: {
          total: deliveryTotal,
          terminal: statuses.success + statuses.failed,
          ...statuses,
          first_created_at: deliveryAggregate._min.createdAt?.toISOString() ?? null,
          last_updated_at: lastDeliveryUpdatedAt?.toISOString() ?? null,
        },
        attempts: {
          total: attempts,
          average_per_delivery:
            deliveryTotal === 0
              ? null
              : Number((attempts / deliveryTotal).toFixed(4)),
        },
        timing: {
          post_ingestion_drain_ms: postIngestionDrainMs,
          total_pipeline_ms: totalPipelineMs,
        },
        measured_at: new Date().toISOString(),
      };
    }

    const controlServer = createServer(async (request, response) => {
      try {
        const url = new URL(request.url ?? "/", "http://control.local");

        if (request.method === "GET" && url.pathname === "/control/health") {
          jsonResponse(response, 200, { ok: true });
          return;
        }

        if (request.method === "POST" && url.pathname === "/control/run/start") {
          await readBody(request);
          runStartedAt = new Date();
          resetReceiverStats();
          jsonResponse(response, 200, {
            ok: true,
            run_started_at: runStartedAt.toISOString(),
          });
          return;
        }

        if (request.method === "GET" && url.pathname === "/control/stats") {
          jsonResponse(response, 200, await buildStats());
          return;
        }

        if (request.method === "POST" && url.pathname === "/control/shutdown") {
          await readBody(request);
          jsonResponse(response, 200, { ok: true });
          setTimeout(() => {
            shutdown().then(
              () => process.exit(0),
              () => process.exit(1),
            );
          }, 50);
          return;
        }

        jsonResponse(response, 404, { error: "not_found" });
      } catch (error) {
        jsonResponse(response, 500, {
          error: "control_error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });

    const controlAddress = await listen(
      controlServer,
      CONTROL_PORT,
      CONTROL_HOST,
    );
    const controlPort = controlAddress.port;

    const session = {
      api_base_url: `${apiBaseUrl}`,
      api_key: provisioned.plaintextApiKey,
      endpoint_id: endpoint.id,
      receiver_url: receiverUrl,
      event_type: EVENT_TYPE,
      worker_concurrency: config.workerConcurrency,
      control_url: `http://127.0.0.1:${controlPort}`,
    };

    if (process.env.LOAD_SESSION_FILE) {
      writeFileSync(
        process.env.LOAD_SESSION_FILE,
        `${JSON.stringify(session, null, 2)}\n`,
        "utf8",
      );
    }

    console.log(`LOAD_SESSION ${JSON.stringify(session)}`);

    let closing;
    async function shutdown() {
      closing ??= (async () => {
        await closeServer(controlServer).catch(() => undefined);
        await runtime.close().catch(() => undefined);
        await closeServer(receiverServer).catch(() => undefined);
      })();
      return closing;
    }

    process.once("SIGINT", () => {
      shutdown().finally(() => process.exit(0));
    });
    process.once("SIGTERM", () => {
      shutdown().finally(() => process.exit(0));
    });
  } catch (error) {
    await runtime.close().catch(() => undefined);
    await closeServer(receiverServer).catch(() => undefined);
    throw error;
  }
}

main().catch((error) => {
  console.error(
    `Load-test stack failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
