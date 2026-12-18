import type { IncomingMessage, ServerResponse } from "node:http";

import pino, {
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from "pino";

import { REDACTED_VALUE, redactSecrets } from "../security/redaction.js";

/**
 * D19: structured Pino JSON logs. Every credential and payload-like field is
 * removed before serialization, on top of Pino's own path redaction, so callers
 * cannot accidentally write a secret or event/response body into a log line.
 */
export const LOG_LEVELS = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface CreateLoggerOptions {
  /** Defaults to `silent` while tests run and `info` otherwise. */
  level?: LogLevel;
  /** Test/CLI destination override. Production writes JSON to stdout. */
  destination?: DestinationStream;
}

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "x-bootstrap-key",
  "cookie",
  "set-cookie",
]);

/**
 * Field names whose values are never safe to log (D19). Keys are normalized by
 * lowercasing and dropping separators, so `x-bootstrap-key`, `X_Bootstrap_Key`,
 * and `xBootstrapKey` all match.
 */
const SENSITIVE_FIELD_NAMES = new Set([
  "authorization",
  "proxyauthorization",
  "xbootstrapkey",
  "bootstrapkey",
  "apikey",
  "plaintextapikey",
  "keyhash",
  "signingsecret",
  "signingsecretciphertext",
  "secret",
  "secretencryptionkey",
  "secretkeyversion",
  "payload",
  "rawpayload",
  "rawbody",
  "requestbody",
  "responsebody",
  "body",
  "password",
  "token",
  "claimtoken",
  "cookie",
  "setcookie",
]);

function normalizeFieldName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * Recursively sanitizes plain log fields. Strings are scanned for generated
 * credential formats, sensitive/payload field names are replaced wholesale,
 * and non-plain values (Error, HTTP request/response, Date, Buffer) are left
 * for their serializers or Pino's safe stringifier.
 */
export function sanitizeLogValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (value instanceof Error) {
    return value;
  }

  if (depth >= 8) {
    return "[TRUNCATED]";
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[CIRCULAR]";
    }

    seen.add(value);
    const sanitized = value.map((item) => sanitizeLogValue(item, depth + 1, seen));
    seen.delete(value);
    return sanitized;
  }

  if (!isPlainObject(value)) {
    return value;
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }

  seen.add(value);
  const sanitized: Record<string, unknown> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_FIELD_NAMES.has(normalizeFieldName(key))) {
      sanitized[key] = REDACTED_VALUE;
    } else {
      sanitized[key] = sanitizeLogValue(entry, depth + 1, seen);
    }
  }

  seen.delete(value);
  return sanitized;
}

function copySerializedValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (value instanceof Error) {
    return serializeError(value);
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }

  seen.add(value);

  if (Array.isArray(value)) {
    const copy = value.map((entry) => copySerializedValue(entry, seen));
    seen.delete(value);
    return copy;
  }

  // pino.stdSerializers.err returns objects with a custom prototype, so copy
  // their own enumerable fields into a plain record before sanitizing.
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    copy[key] = copySerializedValue(entry, seen);
  }

  seen.delete(value);
  return copy;
}

/**
 * Error serializer that keeps type/message/stack for debugging while applying
 * the same credential redaction as every other log field.
 */
export function serializeError(error: unknown): unknown {
  if (!(error instanceof Error)) {
    return sanitizeLogValue(error);
  }

  const serialized = pino.stdSerializers.err(error) as unknown;

  return sanitizeLogValue(copySerializedValue(serialized));
}

export function redactHeaderValue(name: string, value: unknown): unknown {
  const lower = name.toLowerCase();

  if (SENSITIVE_HEADER_NAMES.has(lower)) {
    return REDACTED_VALUE;
  }

  if (typeof value === "string") {
    return redactSecrets(value);
  }

  if (Array.isArray(value)) {
    return value.map((entry) =>
      typeof entry === "string" ? redactSecrets(entry) : entry,
    );
  }

  return value;
}

/**
 * Log-safe request view. Headers are retained for debugging but credential
 * headers are always replaced with `[REDACTED]`; bodies are never included.
 */
export function serializeRequest(request: IncomingMessage): Record<string, unknown> {
  const headers: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (value !== undefined) {
      headers[name.toLowerCase()] = redactHeaderValue(name, value);
    }
  }

  const id = (request as IncomingMessage & { id?: unknown }).id;

  return {
    id: typeof id === "string" ? id : undefined,
    method: request.method,
    url: request.url,
    headers,
    remoteAddress: request.socket?.remoteAddress,
  };
}

/** Log-safe response view: no response bodies or headers (D19). */
export function serializeResponse(
  response: ServerResponse,
): Record<string, unknown> {
  return { statusCode: response.statusCode };
}

/**
 * Redaction paths are a second line of defense behind the sanitizers above.
 * They also cover raw header objects passed directly to the logger.
 */
const REDACT_PATHS = [
  "authorization",
  "proxy-authorization",
  '"x-bootstrap-key"',
  "headers.authorization",
  'headers["x-bootstrap-key"]',
  'req.headers["authorization"]',
  'req.headers["x-bootstrap-key"]',
  "apiKey",
  "api_key",
  "plaintextApiKey",
  "keyHash",
  "key_hash",
  "signingSecret",
  "signing_secret",
  "signingSecretCiphertext",
  "signing_secret_ciphertext",
  "secretEncryptionKey",
  "payload",
  "rawPayload",
  "raw_payload",
  "body",
  "responseBody",
  "response_body",
];

/**
 * Builds the process logger. Pino's JSON output is the operational log format
 * (D19); `redact`, the custom serializers, and `hooks.logMethod` ensure no
 * credential, signing secret, or payload/response body leaves the process.
 */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const level =
    options.level ?? (process.env["NODE_ENV"] === "test" ? "silent" : "info");

  const loggerOptions: LoggerOptions = {
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: REDACTED_VALUE,
    },
    serializers: {
      err: (error: unknown) => serializeError(error),
      req: (request: unknown) => serializeRequest(request as IncomingMessage),
      res: (response: unknown) =>
        serializeResponse(response as ServerResponse),
    },
    formatters: {
      bindings(bindings) {
        return sanitizeLogValue(bindings) as Record<string, unknown>;
      },
    },
    hooks: {
      logMethod(inputArgs, method) {
        const sanitized = inputArgs.map((argument) =>
          sanitizeLogValue(argument),
        );
        return method.apply(this, sanitized as Parameters<typeof method>);
      },
    },
  };

  return options.destination === undefined
    ? pino(loggerOptions)
    : pino(loggerOptions, options.destination);
}

/**
 * CLI error logger: same JSON/redaction configuration, written to stderr so
 * human-facing stdout (for example the one-time provisioned API key) stays
 * separate from structured logs.
 */
export function createStderrLogger(
  options: Omit<CreateLoggerOptions, "destination"> = {},
): Logger {
  return createLogger({
    ...options,
    destination: pino.destination({ dest: 2, sync: true }),
  });
}

/** Shared fallback logger for call sites that were not given one explicitly. */
export const defaultLogger: Logger = createLogger();
