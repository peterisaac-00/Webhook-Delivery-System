import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  decryptSigningSecret,
  encryptSigningSecret,
  generateSigningSecret,
  SECRET_ENCRYPTION_KEY_BYTES,
  SIGNING_SECRET_MARKER,
  SIGNING_SECRET_RANDOM_BYTES,
} from "../../src/endpoints/signing-secret";

const encryptionKey = randomBytes(SECRET_ENCRYPTION_KEY_BYTES);

describe("generateSigningSecret", () => {
  it("uses the documented whsec_ format", () => {
    const secret = generateSigningSecret();

    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(secret.startsWith(SIGNING_SECRET_MARKER)).toBe(true);
    expect(
      Buffer.from(secret.slice(SIGNING_SECRET_MARKER.length), "base64url"),
    ).toHaveLength(SIGNING_SECRET_RANDOM_BYTES);
  });

  it("produces a different secret each time", () => {
    const secrets = new Set(Array.from({ length: 20 }, () => generateSigningSecret()));
    expect(secrets.size).toBe(20);
  });
});

describe("encryptSigningSecret", () => {
  it("stores iv:tag:ciphertext with base64url parts and no plaintext", () => {
    const secret = generateSigningSecret();
    const encrypted = encryptSigningSecret(secret, encryptionKey);

    expect(encrypted).toMatch(/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(encrypted).not.toContain(secret);
    expect(decryptSigningSecret(encrypted, encryptionKey)).toBe(secret);
  });

  it("uses a fresh IV for every encryption", () => {
    const secret = generateSigningSecret();
    const first = encryptSigningSecret(secret, encryptionKey);
    const second = encryptSigningSecret(secret, encryptionKey);

    expect(first).not.toBe(second);
    expect(first.split(":")[0]).not.toBe(second.split(":")[0]);
  });

  it("rejects keys that are not exactly 32 bytes", () => {
    const secret = generateSigningSecret();

    expect(() => encryptSigningSecret(secret, randomBytes(31))).toThrow(
      /exactly 32 bytes/,
    );
    expect(() => encryptSigningSecret(secret, randomBytes(33))).toThrow(
      /exactly 32 bytes/,
    );
  });
});

describe("decryptSigningSecret", () => {
  it("rejects the wrong key and tampered ciphertext", () => {
    const secret = generateSigningSecret();
    const encrypted = encryptSigningSecret(secret, encryptionKey);
    const otherKey = randomBytes(SECRET_ENCRYPTION_KEY_BYTES);

    expect(() => decryptSigningSecret(encrypted, otherKey)).toThrow();

    const [iv, tag, ciphertext] = encrypted.split(":");
    const first = ciphertext?.startsWith("A") === true ? "B" : "A";
    const tampered = `${iv}:${tag}:${first}${ciphertext?.slice(1)}`;
    expect(() => decryptSigningSecret(tampered, encryptionKey)).toThrow();
  });

  it("rejects malformed ciphertext structures", () => {
    expect(() => decryptSigningSecret("not-a-ciphertext", encryptionKey)).toThrow(
      /malformed/,
    );
    expect(() => decryptSigningSecret("a:b", encryptionKey)).toThrow(/malformed/);
    expect(() => decryptSigningSecret("a:b:", encryptionKey)).toThrow(/malformed/);
  });
});
