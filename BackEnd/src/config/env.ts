import { z } from "zod";

import { BOOTSTRAP_API_KEY_MIN_LENGTH } from "../auth/bootstrap-key.js";

/**
 * Startup configuration. Every value is validated before the process opens a
 * database connection or binds a port, so a bad deployment fails immediately
 * instead of serving traffic with incomplete settings.
 */
export interface AppConfig {
  databaseUrl: string;
  redisUrl: string;
  /** AES-256-GCM master key decoded from `SECRET_ENCRYPTION_KEY` (D4). */
  secretEncryptionKey: Buffer;
  /** Env-only admin key for `/api/v1/api-keys` (D6). Never persisted. */
  bootstrapApiKey: string;
  /** D30: plain http endpoint URLs are accepted only when enabled locally. */
  allowInsecureHttp: boolean;
  port: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const SECRET_ENCRYPTION_KEY_BYTES = 32;

// Standard base64 only: four-character groups with correct `=` padding.
// `Buffer.from` silently ignores invalid characters, so the shape is checked
// before decoding.
const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function urlSchema(protocols: readonly string[]) {
  return z
    .string()
    .trim()
    .min(1, { message: "is required" })
    .superRefine((value, ctx) => {
      let url: URL;

      try {
        url = new URL(value);
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "must be an absolute URL",
        });
        return;
      }

      if (!protocols.includes(url.protocol)) {
        ctx.addIssue({
          code: "custom",
          message: `must use ${protocols.join(" or ")}`,
        });
      }
    });
}

function secretEncryptionKeySchema() {
  return z
    .string()
    .trim()
    .min(1, { message: "is required" })
    .superRefine((value, ctx) => {
      if (!BASE64_PATTERN.test(value)) {
        ctx.addIssue({
          code: "custom",
          message: "must be a standard base64 string",
        });
        return;
      }

      const decodedLength = Buffer.from(value, "base64").length;

      if (decodedLength !== SECRET_ENCRYPTION_KEY_BYTES) {
        ctx.addIssue({
          code: "custom",
          message: `must decode to exactly ${SECRET_ENCRYPTION_KEY_BYTES} bytes (got ${decodedLength})`,
        });
      }
    });
}

const envSchema = z.object({
  DATABASE_URL: urlSchema(["postgres:", "postgresql:"]),
  REDIS_URL: urlSchema(["redis:", "rediss:"]),
  SECRET_ENCRYPTION_KEY: secretEncryptionKeySchema(),
  BOOTSTRAP_API_KEY: z
    .string()
    .trim()
    .min(BOOTSTRAP_API_KEY_MIN_LENGTH, {
      message: `must be a high-entropy string of at least ${BOOTSTRAP_API_KEY_MIN_LENGTH} characters`,
    }),
  // D30: https is required unless this is explicitly enabled for local testing.
  // An empty value means the default (`false`).
  ALLOW_INSECURE_HTTP: z
    .string()
    .trim()
    .optional()
    .superRefine((value, ctx) => {
      if (value !== undefined && value !== "" && value !== "true" && value !== "false") {
        ctx.addIssue({
          code: "custom",
          message: "must be true or false",
        });
      }
    })
    .transform((value) => value === "true"),
  // 0 asks the OS for an ephemeral port, which keeps integration tests from
  // colliding with a running development server. An empty value means "use the
  // default" instead of coercing to 0.
  PORT: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === undefined || value === "" ? 3000 : Number(value)))
    .pipe(
      z
        .number()
        .int()
        .min(0, { message: "must be between 0 and 65535" })
        .max(65535, { message: "must be between 0 and 65535" }),
    ),
});

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length === 0 ? "(root)" : issue.path.join(".");
      return `  - ${path}: ${issue.message}`;
    })
    .join("\n");
}

/**
 * Parses and validates the process environment. Throws `ConfigError` with one
 * line per problem; values are never echoed because some are secrets.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    throw new ConfigError(
      `Invalid environment configuration:\n${formatIssues(parsed.error)}`,
    );
  }

  return {
    databaseUrl: parsed.data.DATABASE_URL,
    redisUrl: parsed.data.REDIS_URL,
    secretEncryptionKey: Buffer.from(parsed.data.SECRET_ENCRYPTION_KEY, "base64"),
    bootstrapApiKey: parsed.data.BOOTSTRAP_API_KEY,
    allowInsecureHttp: parsed.data.ALLOW_INSECURE_HTTP,
    port: parsed.data.PORT,
  };
}
