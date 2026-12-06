import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { ConfigError, loadConfig } from "../../src/config/env";

const VALID_SECRET_KEY = randomBytes(32).toString("base64");
const VALID_BOOTSTRAP_KEY = "b".repeat(43);

function validEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DATABASE_URL:
      "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=public",
    REDIS_URL: "redis://localhost:6379",
    SECRET_ENCRYPTION_KEY: VALID_SECRET_KEY,
    BOOTSTRAP_API_KEY: VALID_BOOTSTRAP_KEY,
    ALLOW_INSECURE_HTTP: "false",
    PORT: "3000",
    ...overrides,
  };
}

describe("loadConfig", () => {
  it("parses a complete environment", () => {
    const config = loadConfig(validEnv());

    expect(config.databaseUrl).toBe(
      "postgresql://webhook:webhook_dev_password@localhost:5432/webhook?schema=public",
    );
    expect(config.redisUrl).toBe("redis://localhost:6379");
    expect(config.bootstrapApiKey).toBe(VALID_BOOTSTRAP_KEY);
    expect(config.allowInsecureHttp).toBe(false);
    expect(config.port).toBe(3000);
    expect(Buffer.isBuffer(config.secretEncryptionKey)).toBe(true);
    expect(config.secretEncryptionKey).toHaveLength(32);
    expect(config.secretEncryptionKey.equals(Buffer.from(VALID_SECRET_KEY, "base64"))).toBe(
      true,
    );
  });

  it("defaults the port to 3000", () => {
    expect(loadConfig(validEnv({ PORT: undefined })).port).toBe(3000);
    expect(loadConfig(validEnv({ PORT: "" })).port).toBe(3000);
  });

  it("defaults insecure http endpoints to disabled", () => {
    expect(loadConfig(validEnv({ ALLOW_INSECURE_HTTP: undefined })).allowInsecureHttp).toBe(
      false,
    );
    expect(loadConfig(validEnv({ ALLOW_INSECURE_HTTP: "" })).allowInsecureHttp).toBe(false);
  });

  it("parses ALLOW_INSECURE_HTTP as a boolean", () => {
    expect(loadConfig(validEnv({ ALLOW_INSECURE_HTTP: "true" })).allowInsecureHttp).toBe(
      true,
    );
    expect(loadConfig(validEnv({ ALLOW_INSECURE_HTTP: "false" })).allowInsecureHttp).toBe(
      false,
    );
  });

  it("rejects an invalid ALLOW_INSECURE_HTTP value", () => {
    expect(() =>
      loadConfig(validEnv({ ALLOW_INSECURE_HTTP: "yes" })),
    ).toThrow(ConfigError);
  });

  it("defaults the process role to all", () => {
    expect(loadConfig(validEnv({ PROCESS_ROLE: undefined })).processRole).toBe("all");
    expect(loadConfig(validEnv({ PROCESS_ROLE: "" })).processRole).toBe("all");
  });

  it.each(["api", "worker", "all"] as const)(
    "accepts the %s process role",
    (role) => {
      expect(loadConfig(validEnv({ PROCESS_ROLE: role })).processRole).toBe(role);
    },
  );

  it("trims the process role", () => {
    expect(loadConfig(validEnv({ PROCESS_ROLE: " worker " })).processRole).toBe(
      "worker",
    );
  });

  it("rejects an invalid process role", () => {
    expect(() => loadConfig(validEnv({ PROCESS_ROLE: "scheduler" }))).toThrow(
      ConfigError,
    );
  });

  it("defaults worker concurrency to 5", () => {
    expect(
      loadConfig(validEnv({ WORKER_CONCURRENCY: undefined })).workerConcurrency,
    ).toBe(5);
    expect(
      loadConfig(validEnv({ WORKER_CONCURRENCY: "" })).workerConcurrency,
    ).toBe(5);
  });

  it("accepts worker concurrency boundaries", () => {
    expect(
      loadConfig(validEnv({ WORKER_CONCURRENCY: "1" })).workerConcurrency,
    ).toBe(1);
    expect(
      loadConfig(validEnv({ WORKER_CONCURRENCY: "50" })).workerConcurrency,
    ).toBe(50);
  });

  it.each(["0", "51", "-1", "2.5", "many"])(
    "rejects worker concurrency %s",
    (value) => {
      expect(() =>
        loadConfig(validEnv({ WORKER_CONCURRENCY: value })),
      ).toThrow(ConfigError);
    },
  );

  it("accepts postgres, postgresql, redis, and rediss schemes", () => {
    expect(
      loadConfig(
        validEnv({
          DATABASE_URL:
            "postgres://webhook:webhook_dev_password@localhost:5432/webhook",
          REDIS_URL: "rediss://localhost:6379",
        }),
      ),
    ).toBeDefined();
  });

  it("trims surrounding whitespace", () => {
    const config = loadConfig(
      validEnv({
        DATABASE_URL:
          "  postgresql://webhook:webhook_dev_password@localhost:5432/webhook  ",
        REDIS_URL: " redis://localhost:6379 ",
        SECRET_ENCRYPTION_KEY: ` ${VALID_SECRET_KEY} `,
      }),
    );

    expect(config.databaseUrl).toBe(
      "postgresql://webhook:webhook_dev_password@localhost:5432/webhook",
    );
    expect(config.redisUrl).toBe("redis://localhost:6379");
  });

  it.each([
    "DATABASE_URL",
    "REDIS_URL",
    "SECRET_ENCRYPTION_KEY",
    "BOOTSTRAP_API_KEY",
  ] as const)("rejects a missing %s", (name) => {
    expect(() => loadConfig(validEnv({ [name]: undefined }))).toThrow(ConfigError);
  });

  it("rejects a bootstrap key shorter than 32 characters", () => {
    expect(() =>
      loadConfig(validEnv({ BOOTSTRAP_API_KEY: "too-short" })),
    ).toThrow(ConfigError);
  });

  it("trims the bootstrap key", () => {
    expect(
      loadConfig(validEnv({ BOOTSTRAP_API_KEY: `  ${VALID_BOOTSTRAP_KEY}  ` }))
        .bootstrapApiKey,
    ).toBe(VALID_BOOTSTRAP_KEY);
  });

  it("rejects a database URL with the wrong scheme", () => {
    expect(() =>
      loadConfig(validEnv({ DATABASE_URL: "mysql://localhost:3306/webhook" })),
    ).toThrow(ConfigError);
  });

  it("rejects a database URL that is not absolute", () => {
    expect(() =>
      loadConfig(validEnv({ DATABASE_URL: "localhost:5432/webhook" })),
    ).toThrow(ConfigError);
  });

  it("rejects a Redis URL with the wrong scheme", () => {
    expect(() =>
      loadConfig(validEnv({ REDIS_URL: "http://localhost:6379" })),
    ).toThrow(ConfigError);
  });

  it("rejects a secret key that is not base64", () => {
    expect(() =>
      loadConfig(validEnv({ SECRET_ENCRYPTION_KEY: "not base64!" })),
    ).toThrow(ConfigError);
  });

  it("rejects a secret key that decodes to fewer than 32 bytes", () => {
    expect(() =>
      loadConfig({
        ...validEnv(),
        SECRET_ENCRYPTION_KEY: randomBytes(31).toString("base64"),
      }),
    ).toThrow(ConfigError);
  });

  it("rejects a secret key that decodes to more than 32 bytes", () => {
    expect(() =>
      loadConfig({
        ...validEnv(),
        SECRET_ENCRYPTION_KEY: randomBytes(33).toString("base64"),
      }),
    ).toThrow(ConfigError);
  });

  it("rejects an empty secret key", () => {
    expect(() =>
      loadConfig(validEnv({ SECRET_ENCRYPTION_KEY: "" })),
    ).toThrow(ConfigError);
  });

  it("rejects a non-numeric port", () => {
    expect(() => loadConfig(validEnv({ PORT: "http" }))).toThrow(ConfigError);
  });

  it("rejects an out-of-range port", () => {
    expect(() => loadConfig(validEnv({ PORT: "70000" }))).toThrow(ConfigError);
    expect(() => loadConfig(validEnv({ PORT: "-1" }))).toThrow(ConfigError);
  });

  it("does not echo the rejected secret value", () => {
    const invalidSecret = "super-secret-value";

    try {
      loadConfig(validEnv({ SECRET_ENCRYPTION_KEY: invalidSecret }));
      expect.unreachable("loadConfig should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as Error).message).not.toContain(invalidSecret);
    }
  });
});
