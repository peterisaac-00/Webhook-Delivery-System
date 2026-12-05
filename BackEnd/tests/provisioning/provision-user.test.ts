import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { hashApiKey } from "../../src/auth/api-key";
import {
  readBootstrapApiKey,
  verifyBootstrapApiKey,
} from "../../src/auth/bootstrap-key";
import { createPrismaClient } from "../../src/db/client";
import {
  provisionUserWithApiKey,
  UserAlreadyExistsError,
} from "../../src/provisioning/provision-user";

const prisma = createPrismaClient();

async function truncateAll(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
  );
}

beforeEach(truncateAll);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("provisionUserWithApiKey", () => {
  it("creates a user and stores only the API key hash and metadata", async () => {
    const result = await provisionUserWithApiKey(prisma, {
      email: "owner@example.com",
      name: "Owner",
    });

    expect(result.plaintextApiKey).toMatch(/^whk_[A-Za-z0-9_-]{43}$/);
    expect(result.user.email).toBe("owner@example.com");
    expect(result.user.name).toBe("Owner");

    const stored = await prisma.apiKey.findUniqueOrThrow({
      where: { keyHash: hashApiKey(result.plaintextApiKey) },
      include: { user: true },
    });

    expect(stored.id).toBe(result.apiKey.id);
    expect(stored.userId).toBe(result.user.id);
    expect(stored.user.email).toBe("owner@example.com");
    expect(stored.prefix).toBe(result.apiKey.prefix);
    expect(stored.lastFour).toBe(result.apiKey.lastFour);
    expect(stored.keyHash).toMatch(/^[a-f0-9]{64}$/);

    const serializedRows = JSON.stringify([result.user, stored]);
    expect(serializedRows).not.toContain(result.plaintextApiKey);
  });

  it("yields a usable ingestion key and a usable admin key", async () => {
    const bootstrapKey = "b".repeat(43);
    const result = await provisionUserWithApiKey(prisma, {
      email: "ingest@example.com",
    });

    // A key lookup by hash is the authentication path M1.5 will use.
    const authenticated = await prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(result.plaintextApiKey) },
      include: { user: true },
    });

    expect(authenticated?.user.id).toBe(result.user.id);
    expect(authenticated?.user.email).toBe("ingest@example.com");

    const configuredAdminKey = readBootstrapApiKey({
      BOOTSTRAP_API_KEY: bootstrapKey,
    });
    expect(verifyBootstrapApiKey(bootstrapKey, configuredAdminKey)).toBe(true);
    expect(verifyBootstrapApiKey("wrong-key", configuredAdminKey)).toBe(false);
  });

  it("creates only one key for a fresh user", async () => {
    const result = await provisionUserWithApiKey(prisma, {
      email: "single@example.com",
    });

    expect(await prisma.apiKey.count({ where: { userId: result.user.id } })).toBe(1);
  });

  it("rejects an existing email without creating another key", async () => {
    const first = await provisionUserWithApiKey(prisma, {
      email: "duplicate@example.com",
    });

    await expect(
      provisionUserWithApiKey(prisma, { email: "duplicate@example.com" }),
    ).rejects.toBeInstanceOf(UserAlreadyExistsError);

    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.apiKey.count()).toBe(1);
    expect(await prisma.apiKey.count({ where: { userId: first.user.id } })).toBe(1);
  });
});
