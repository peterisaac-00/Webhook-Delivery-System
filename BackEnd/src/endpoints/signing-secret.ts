import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Endpoint signing secrets follow D4: `whsec_` plus 32 cryptographically
 * secure random bytes encoded as base64url. The plaintext is returned once at
 * creation; at rest only the AES-256-GCM ciphertext is stored.
 */
export const SIGNING_SECRET_MARKER = "whsec_";
export const SIGNING_SECRET_RANDOM_BYTES = 32;
export const SECRET_ENCRYPTION_KEY_BYTES = 32;

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Generates a new endpoint signing secret. Never log or persist the result.
 */
export function generateSigningSecret(): string {
  const randomPart = randomBytes(SIGNING_SECRET_RANDOM_BYTES).toString("base64url");
  return `${SIGNING_SECRET_MARKER}${randomPart}`;
}

function assertEncryptionKey(key: Buffer): void {
  if (key.length !== SECRET_ENCRYPTION_KEY_BYTES) {
    throw new Error(
      `SECRET_ENCRYPTION_KEY must decode to exactly ${SECRET_ENCRYPTION_KEY_BYTES} bytes`,
    );
  }
}

/**
 * Encrypts a signing secret with AES-256-GCM (D4). The stored value is
 * `iv:tag:ciphertext`, with each part encoded as base64url. A fresh 12-byte IV
 * is used for every call.
 */
export function encryptSigningSecret(secret: string, key: Buffer): string {
  assertEncryptionKey(key);

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [iv, tag, ciphertext].map((part) => part.toString("base64url")).join(":");
}

/**
 * Decrypts a stored signing secret. The API encrypts on create but never
 * decrypts during normal runtime; this is used by the worker (M3) and tests.
 */
export function decryptSigningSecret(payload: string, key: Buffer): string {
  assertEncryptionKey(key);

  const parts = payload.split(":");

  if (parts.length !== 3) {
    throw new Error("Stored signing secret ciphertext is malformed");
  }

  const [ivPart, tagPart, ciphertextPart] = parts;

  if (
    ivPart === undefined ||
    tagPart === undefined ||
    ciphertextPart === undefined ||
    ivPart === "" ||
    tagPart === "" ||
    ciphertextPart === ""
  ) {
    throw new Error("Stored signing secret ciphertext is malformed");
  }

  const iv = Buffer.from(ivPart, "base64url");
  const tag = Buffer.from(tagPart, "base64url");
  const ciphertext = Buffer.from(ciphertextPart, "base64url");

  if (iv.length !== IV_BYTES) {
    throw new Error("Stored signing secret IV is malformed");
  }

  if (tag.length !== TAG_BYTES) {
    throw new Error("Stored signing secret authentication tag is malformed");
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
