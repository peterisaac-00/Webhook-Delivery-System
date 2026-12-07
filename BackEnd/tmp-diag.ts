import { randomBytes } from "node:crypto";

import { loadConfig } from "./src/config/env.js";
import { createPrismaClient } from "./src/db/client.js";
import {
  encryptSigningSecret,
  generateSigningSecret,
} from "./src/endpoints/signing-secret.js";
import { provisionUserWithApiKey } from "./src/provisioning/provision-user.js";
import { startRuntime } from "./src/runtime.js";
import { testDatabaseUrl, testRedisUrl } from "./tests/setup/env.js";
import { startHttpReceiver } from "./tests/support/http-receiver.js";

const prisma = createPrismaClient(process.env["DATABASE_URL"]);
await prisma.$executeRawUnsafe(
  'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
);

const receiver = await startHttpReceiver((request, response) => {
  console.log("receiver hit", request.method, request.url);
  response.writeHead(200);
  response.end("ok");
});

const config = loadConfig({
  DATABASE_URL: testDatabaseUrl,
  REDIS_URL: testRedisUrl,
  SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  BOOTSTRAP_API_KEY: "b".repeat(43),
  PORT: "0",
  PROCESS_ROLE: "all",
  ALLOW_INSECURE_HTTP: "true",
});

const runtime = await startRuntime(config);
console.log("runtime", runtime.role, Boolean(runtime.server), Boolean(runtime.worker));

const queue = runtime.server!.deliveryQueue.queue;
const worker = runtime.worker!.worker;
worker.on("active", (job) => console.log("job active", job.id, job.data));
worker.on("completed", (job) => console.log("job completed", job.id));
worker.on("failed", (job, error) => console.log("job failed", job?.id, error.message));
worker.on("error", (error) => console.log("worker error", error.message));

const provisioned = await provisionUserWithApiKey(runtime.server!.prisma, {
  email: "diag@example.com",
});
const endpoint = await prisma.endpoint.create({
  data: {
    userId: provisioned.user.id,
    url: receiver.url,
    eventTypes: ["order.created"],
    signingSecretCiphertext: encryptSigningSecret(
      generateSigningSecret(),
      config.secretEncryptionKey,
    ),
  },
});
const event = await prisma.event.create({
  data: {
    userId: provisioned.user.id,
    type: "order.created",
    payload: { hello: "world" },
    rawPayload: '{"hello":"world"}',
  },
});
const original = await prisma.delivery.create({
  data: {
    eventId: event.id,
    endpointId: endpoint.id,
    status: "failed",
    attemptCount: 5,
  },
});

const baseUrl = `http://127.0.0.1:${runtime.server!.port}`;
const response = await fetch(`${baseUrl}/api/v1/deliveries/${original.id}/retry`, {
  method: "POST",
  headers: { Authorization: `Bearer ${provisioned.plaintextApiKey}` },
});
const body = (await response.json()) as { delivery_id: string };
console.log("retry response", response.status, body);

await new Promise((resolve) => setTimeout(resolve, 2_000));

console.log(
  "db",
  await prisma.delivery.findMany({
    select: { id: true, status: true, attemptCount: true },
  }),
);
console.log({
  waiting: await queue.getWaitingCount(),
  delayed: await queue.getDelayedCount(),
  active: await queue.getActiveCount(),
  failed: await queue.getFailedCount(),
  completed: await queue.getCompletedCount(),
});

await runtime.close();
await receiver.close();
await prisma.$disconnect();
