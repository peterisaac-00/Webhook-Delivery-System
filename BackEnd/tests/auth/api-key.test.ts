import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  API_KEY_MARKER,
  generateApiKey,
  hashApiKey,
} from "../../src/auth/api-key";

describe("generateApiKey", () => {
  it("creates a whk_ key with a 32-byte base64url random part (D3)", () => {
    const { key } = generateApiKey();

    expect(key.startsWith(API_KEY_MARKER)).toBe(true);
    expect(key.slice(API_KEY_MARKER.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("derives the stored hash, prefix, and last four exactly as D3 specifies", () => {
    const generated = generateApiKey();
    const randomPart = generated.key.slice(API_KEY_MARKER.length);

    expect(generated.keyHash).toBe(
      createHash("sha256").update(generated.key, "utf8").digest("hex"),
    );
    expect(generated.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(generated.prefix).toBe(randomPart.slice(0, 8));
    expect(generated.lastFour).toBe(generated.key.slice(-4));
    expect(hashApiKey(generated.key)).toBe(generated.keyHash);
  });

  it("does not repeat keys", () => {
    const keys = new Set(Array.from({ length: 100 }, () => generateApiKey().key));

    expect(keys.size).toBe(100);
  });
});

describe("hashApiKey", () => {
  it("is deterministic and key-specific", () => {
    const first = generateApiKey().key;
    const second = generateApiKey().key;

    expect(hashApiKey(first)).toBe(hashApiKey(first));
    expect(hashApiKey(first)).not.toBe(hashApiKey(second));
  });
});
