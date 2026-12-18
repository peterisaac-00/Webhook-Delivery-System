import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { loadConfig } from "../config/env.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createStderrLogger } from "../logging/logger.js";
import { provisionUserWithApiKey } from "../provisioning/provision-user.js";
import { startRuntime, type RunningRuntime } from "../runtime.js";
import { redactSecrets } from "../security/redaction.js";

// CLI errors are structured JSON on stderr; stdout remains the human-readable
// demo summary. All runtime logs from startRuntime use the Pino process logger.
const errorLogger = createStderrLogger();

const DEMO_EVENT_TYPE = "demo.created";
const DEMO_PAYLOAD = '{ "demo": true, "message": "Hello from the webhook delivery system" }';
const DEMO_RECEIVER_PATH = "/demo/webhook";

export const DEMO_USAGE = `Usage:
  npm run demo -- [--url <receiver-url>] [--email <email>]

Runs the full M1 path in one process: provisions a demo user, creates an
endpoint through the API, ingests an event, lets the worker deliver it, and
prints the recorded attempt.

Options:
  --url <receiver-url>  Target receiver. Defaults to a temporary local receiver
                        so the demo can run without network access. Pass a
                        webhook.site URL to demonstrate a real external delivery.
  --email <email>       Email for the demo user. Defaults to a unique address.
  -h, --help            Show this help.

Required environment (normally from BackEnd/.env):
  DATABASE_URL, REDIS_URL, SECRET_ENCRYPTION_KEY, BOOTSTRAP_API_KEY.

The demo needs PostgreSQL and Redis from Infra/docker-compose.yml to be running.`;

interface DemoArgs {
  url?: string;
  email?: string;
  help: boolean;
}

export class DemoArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoArgsError";
  }
}

export function parseDemoArgs(argv: string[]): DemoArgs {
  let parsed: ReturnType<typeof parseArgs>;

  try {
    parsed = parseArgs({
      args: argv,
      options: {
        url: { type: "string" },
        email: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid arguments";
    throw new DemoArgsError(message);
  }

  if (parsed.values.help === true) {
    return { help: true };
  }

  const url = typeof parsed.values.url === "string" ? parsed.values.url.trim() : undefined;
  const email = typeof parsed.values.email === "string" ? parsed.values.email.trim() : undefined;

  if (url === "") {
    throw new DemoArgsError("--url must not be empty");
  }

  if (email === "") {
    throw new DemoArgsError("--email must not be empty");
  }

  return {
    help: false,
    ...(url === undefined ? {} : { url }),
    ...(email === undefined ? {} : { email }),
  };
}

interface ReceivedRequest {
  method?: string;
  path?: string;
  contentType?: string;
  eventId?: string;
  body?: string;
}

interface LocalReceiver {
  url: string;
  received: Promise<ReceivedRequest>;
  close(): Promise<void>;
}

/**
 * A tiny loopback receiver so the demo is self-contained when no external
 * webhook.site URL is supplied.
 */
async function startLocalReceiver(): Promise<LocalReceiver> {
  let resolveReceived!: (request: ReceivedRequest) => void;
  const received = new Promise<ReceivedRequest>((resolve) => {
    resolveReceived = resolve;
  });

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];

    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk));
    }

    resolveReceived({
      method: request.method,
      path: request.url,
      contentType: String(request.headers["content-type"] ?? ""),
      eventId: String(request.headers["x-webhook-event-id"] ?? ""),
      body: Buffer.concat(chunks).toString("utf8"),
    });

    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end("received");
  });

  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      reject(error);
    };

    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}${DEMO_RECEIVER_PATH}`,
    received,
    close() {
      return new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}

function waitForRequest(receiver: LocalReceiver, timeoutMs = 15_000): Promise<ReceivedRequest> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for the local receiver"));
    }, timeoutMs);

    receiver.received.then(
      (request) => {
        clearTimeout(timer);
        resolve(request);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function waitForAttempt(
  prisma: PrismaClient,
  deliveryId: string,
  timeoutMs = 15_000,
) {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const attempt = await prisma.deliveryAttempt.findFirst({
      where: { deliveryId },
    });

    if (attempt !== null) {
      return attempt;
    }

    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the delivery attempt");
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function responseErrorText(status: number, body: string): string {
  return `${status}${body === "" ? "" : `: ${body}`}`;
}

async function main(): Promise<void> {
  try {
    loadEnvFile();
  } catch {
    // .env is optional; the caller may supply environment variables directly.
  }

  let args: DemoArgs;

  try {
    args = parseDemoArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof DemoArgsError) {
      errorLogger.error(redactSecrets(error.message));
      process.stderr.write(`${DEMO_USAGE}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  if (args.help) {
    console.log(DEMO_USAGE);
    return;
  }

  let targetProtocol: "http:" | "https:" = "http:";

  if (args.url !== undefined) {
    let parsed: URL;

    try {
      parsed = new URL(args.url);
    } catch {
      throw new Error(`--url must be an absolute http or https URL: ${args.url}`);
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`--url must use http or https: ${args.url}`);
    }

    targetProtocol = parsed.protocol;
  }

  const email = args.email ?? `demo-${randomUUID()}@example.test`;

  const config = loadConfig({
    ...process.env,
    PROCESS_ROLE: "all",
    // The demo owns its server for only a few seconds; an ephemeral port keeps
    // it from colliding with a development server already on PORT.
    PORT: "0",
    ...(targetProtocol === "http:" ? { ALLOW_INSECURE_HTTP: "true" } : {}),
  });

  let receiver: LocalReceiver | undefined;
  let runtime: RunningRuntime | undefined;

  try {
    receiver = args.url === undefined ? await startLocalReceiver() : undefined;
    const targetUrl = args.url ?? receiver?.url;

    if (targetUrl === undefined) {
      throw new Error("Could not determine the demo target URL");
    }

    runtime = await startRuntime(config);

    if (runtime.server === undefined || runtime.worker === undefined) {
      throw new Error("PROCESS_ROLE=all must start both the API and the worker");
    }

    const server = runtime.server;
    const apiUrl = `http://127.0.0.1:${server.port}`;
    const provisioned = await provisionUserWithApiKey(server.prisma, {
      email,
      name: "Demo User",
    });
    const authorization = `Bearer ${provisioned.plaintextApiKey}`;

    const endpointResponse = await fetch(`${apiUrl}/api/v1/endpoints`, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: targetUrl,
        event_types: [DEMO_EVENT_TYPE],
      }),
    });

    if (!endpointResponse.ok) {
      throw new Error(
        `endpoint creation failed with ${responseErrorText(
          endpointResponse.status,
          await endpointResponse.text(),
        )}`,
      );
    }

    const endpoint = (await endpointResponse.json()) as { id: string };

    const eventResponse = await fetch(`${apiUrl}/api/v1/events`, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      body: `{"type":"${DEMO_EVENT_TYPE}","payload":${DEMO_PAYLOAD}}`,
    });

    if (!eventResponse.ok) {
      throw new Error(
        `event ingestion failed with ${responseErrorText(
          eventResponse.status,
          await eventResponse.text(),
        )}`,
      );
    }

    const event = (await eventResponse.json()) as {
      event_id: string;
      delivery_count: number;
    };

    const delivery = await server.prisma.delivery.findFirstOrThrow({
      where: { eventId: event.event_id, endpointId: endpoint.id },
    });
    const attempt = await waitForAttempt(server.prisma, delivery.id);
    const completedDelivery = await server.prisma.delivery.findUniqueOrThrow({
      where: { id: delivery.id },
      select: { status: true, attemptCount: true },
    });

    console.log("Demo summary.");
    console.log(`  API:        ${apiUrl}`);
    console.log(`  User:       ${email}`);
    console.log(`  Endpoint:   ${endpoint.id} -> ${targetUrl}`);
    console.log(`  Event:      ${event.event_id} (${event.delivery_count} delivery)`);
    console.log(
      `  Delivery:   ${completedDelivery.status}, attempts ${completedDelivery.attemptCount}`,
    );
    console.log(
      `  Attempt:    HTTP ${attempt.statusCode ?? "-"} (${attempt.classification})`,
    );

    if (attempt.classification !== "success") {
      throw new Error(
        `The target rejected the demo delivery: HTTP ${
          attempt.statusCode ?? "network error"
        } (${attempt.errorCode ?? attempt.classification})`,
      );
    }

    if (receiver !== undefined) {
      const request = await waitForRequest(receiver);

      console.log("  Receiver saw:");
      console.log(`    ${request.method ?? "?"} ${request.path ?? "?"}`);
      console.log(`    X-Webhook-Event-Id: ${request.eventId ?? ""}`);
      console.log(`    Content-Type: ${request.contentType ?? ""}`);
      console.log(`    Body: ${request.body ?? ""}`);

      if (
        request.eventId !== event.event_id ||
        request.contentType !== "application/json" ||
        request.body !== DEMO_PAYLOAD
      ) {
        throw new Error("The local receiver did not get the expected delivery");
      }
    }
  } finally {
    try {
      await runtime?.close();
    } finally {
      await receiver?.close();
    }
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  main().catch((error: unknown) => {
    const message = redactSecrets(
      error instanceof Error ? error.message : "Unknown error",
    );
    errorLogger.error(`Demo failed: ${message}`);
    process.exitCode = 1;
  });
}
