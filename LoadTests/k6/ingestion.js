import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { Counter, Gauge, Rate, Trend } from "k6/metrics";

// M6.2 k6 load test: event ingestion through the public API plus queue drain
// measured from the load-test control server. D21 defines no numeric thresholds
// and no numeric pass/fail gate; k6 records throughput, p95/p99 latency, error
// rate, and drain time for the committed report.

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const CONTROL_URL = (__ENV.CONTROL_URL || "http://127.0.0.1:3100").replace(
  /\/+$/,
  "",
);
const API_KEY = __ENV.API_KEY || "";
const EVENT_TYPE = __ENV.EVENT_TYPE || "load.test";
const RATE = Number(__ENV.RATE || "100");
const DURATION = __ENV.DURATION || "30s";
const PRE_ALLOCATED_VUS = Number(
  __ENV.PRE_ALLOCATED_VUS || String(Math.max(10, RATE * 2)),
);
const MAX_VUS = Number(
  __ENV.MAX_VUS || String(Math.max(50, RATE * 3)),
);
const DRAIN_TIMEOUT_SECONDS = Number(__ENV.DRAIN_TIMEOUT_SECONDS || "120");
const EXPECTED_DELIVERY_COUNT = Number(__ENV.EXPECTED_DELIVERY_COUNT || "1");
const PADDING_BYTES = Number(__ENV.PADDING_BYTES || "128");

if (!API_KEY) {
  throw new Error("API_KEY is required (run LoadTests/stack.mjs first)");
}

if (!Number.isFinite(RATE) || RATE <= 0) {
  throw new Error(`RATE must be a positive number (got ${__ENV.RATE})`);
}

if (!Number.isFinite(PADDING_BYTES) || PADDING_BYTES < 0) {
  throw new Error(`PADDING_BYTES must be zero or positive (got ${__ENV.PADDING_BYTES})`);
}

const ingestionLatency = new Trend("ingestion_latency", true);
const ingestionSuccess = new Rate("ingestion_success");
const ingestedEvents = new Counter("ingested_events");
const createdDeliveries = new Counter("created_deliveries");
const ingestionErrors = new Counter("ingestion_errors");
const queueDrainSeconds = new Gauge("queue_drain_seconds");
const queueTotalPipelineSeconds = new Gauge("queue_total_pipeline_seconds");
const ingestionThroughput = new Gauge(
  "ingestion_throughput_events_per_second",
);
const deliveryThroughput = new Gauge("delivery_throughput_events_per_second");
const queueDelivered = new Gauge("queue_delivered");
const queueFailed = new Gauge("queue_failed");
const receiverAccepted = new Gauge("receiver_accepted");
const receiverUniqueEvents = new Gauge("receiver_unique_events");

const PADDING = PADDING_BYTES > 0 ? "x".repeat(PADDING_BYTES) : "";

function parseDurationSeconds(value) {
  const text = value.trim();
  const pattern = /(\d+(?:\.\d+)?)(ms|s|m|h)/g;
  const multipliers = { ms: 0.001, s: 1, m: 60, h: 3600 };
  let total = 0;
  let consumed = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index !== consumed) {
      return null;
    }
    total += Number(match[1]) * multipliers[match[2]];
    consumed = pattern.lastIndex;
  }

  return consumed === text.length && consumed > 0 ? total : null;
}

export const options = {
  scenarios: {
    ingestion: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1s",
      duration: DURATION,
      preAllocatedVUs: PRE_ALLOCATED_VUS,
      maxVUs: MAX_VUS,
      gracefulStop: "15s",
      tags: { phase: "ingestion" },
    },
  },
  // D21: no thresholds, so k6 records metrics without a pass/fail gate.
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
};

export function setup() {
  const response = http.post(`${CONTROL_URL}/control/run/start`, null, {
    tags: { name: "CONTROL /control/run/start", phase: "control" },
    timeout: "10s",
  });

  check(response, {
    "control run/start returns 200": (result) => result.status === 200,
  });

  return { controlStarted: response.status === 200 };
}

export default function () {
  const seq = exec.scenario.iterationInTest;
  const body = JSON.stringify({
    type: EVENT_TYPE,
    payload: {
      seq,
      vu: __VU,
      message: "k6 load test event",
      ...(PADDING === "" ? {} : { padding: PADDING }),
    },
  });

  const response = http.post(`${BASE_URL}/api/v1/events`, body, {
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    tags: { name: "POST /api/v1/events", phase: "ingestion" },
    timeout: "15s",
  });

  ingestionLatency.add(response.timings.duration);

  let parsed;
  try {
    parsed = response.json();
  } catch (_error) {
    parsed = null;
  }

  const ok =
    response.status === 202 &&
    parsed !== null &&
    typeof parsed.event_id === "string" &&
    parsed.delivery_count === EXPECTED_DELIVERY_COUNT;

  ingestionSuccess.add(ok);

  if (ok) {
    ingestedEvents.add(1);
    createdDeliveries.add(parsed.delivery_count);
  } else {
    ingestionErrors.add(1);
  }

  check(response, {
    "ingestion returns 202": (result) => result.status === 202,
    "delivery_count matches": () =>
      parsed !== null && parsed.delivery_count === EXPECTED_DELIVERY_COUNT,
  });
}

export function teardown(data) {
  if (!data || data.controlStarted !== true) {
    console.error("drain: skipping because the control run did not start");
    return;
  }

  const deadline = Date.now() + DRAIN_TIMEOUT_SECONDS * 1000;
  let stats = null;
  let drained = false;

  while (Date.now() < deadline) {
    const response = http.get(`${CONTROL_URL}/control/stats`, {
      tags: { name: "CONTROL /control/stats", phase: "drain" },
      timeout: "10s",
    });

    if (response.status === 200) {
      stats = response.json();
      const deliveries = stats.deliveries;
      if (
        deliveries.total > 0 &&
        deliveries.pending === 0 &&
        deliveries.retrying === 0
      ) {
        drained = true;
        break;
      }
    }

    sleep(0.5);
  }

  if (stats === null) {
    console.error("drain: no stats were returned by the control server");
    return;
  }

  const deliveries = stats.deliveries;
  const timing = stats.timing;

  if (timing.post_ingestion_drain_ms !== null) {
    queueDrainSeconds.add(timing.post_ingestion_drain_ms / 1000);
  }
  if (timing.total_pipeline_ms !== null) {
    queueTotalPipelineSeconds.add(timing.total_pipeline_ms / 1000);
  }

  const ingestionWindowSeconds = parseDurationSeconds(DURATION);
  if (ingestionWindowSeconds !== null && ingestionWindowSeconds > 0) {
    ingestionThroughput.add(stats.events.total / ingestionWindowSeconds);
  }
  if (timing.total_pipeline_ms !== null && timing.total_pipeline_ms > 0) {
    deliveryThroughput.add(
      deliveries.total / (timing.total_pipeline_ms / 1000),
    );
  }

  queueDelivered.add(deliveries.success);
  queueFailed.add(deliveries.failed);
  receiverAccepted.add(stats.receiver.accepted);
  receiverUniqueEvents.add(stats.receiver.unique_event_ids);

  check(
    { drained, stats },
    {
      "queue drained before timeout": (result) => result.drained === true,
      "every delivery succeeded": (result) => result.stats.deliveries.failed === 0,
      "receiver accepted every delivery": (result) =>
        result.stats.receiver.accepted === result.stats.deliveries.total,
    },
  );

  console.log(
    `LOAD_DRAIN ${JSON.stringify({
      drained,
      events: stats.events.total,
      deliveries,
      attempts: stats.attempts,
      receiver: stats.receiver,
      timing,
    })}`,
  );
}
