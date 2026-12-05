import { createHash, randomBytes } from "node:crypto";

/**
 * User API keys follow D3: `whk_` followed by 32 random bytes encoded as
 * base64url. Only the SHA-256 hash, an 8-character prefix, and the final four
 * characters are stored; the plaintext key is shown once at creation.
 */
export const API_KEY_MARKER = "whk_";
export const API_KEY_RANDOM_BYTES = 32;
export const API_KEY_PREFIX_LENGTH = 8;
export const API_KEY_LAST_FOUR_LENGTH = 4;

export interface GeneratedApiKey {
  /** Plaintext key. Never persist or log this value. */
  key: string;
  /** SHA-256 hex digest used for database lookups. */
  keyHash: string;
  /** First eight characters of the random part after the `whk_` marker. */
  prefix: string;
  /** Final four characters of the complete plaintext key. */
  lastFour: string;
}

/**
 * Hashes an API key with SHA-256. High-entropy random keys do not need a
 * password hashing function (D3).
 */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/**
 * Generates a new user API key and the metadata stored alongside its hash.
 */
export function generateApiKey(): GeneratedApiKey {
  const randomPart = randomBytes(API_KEY_RANDOM_BYTES).toString("base64url");
  const key = `${API_KEY_MARKER}${randomPart}`;

  return {
    key,
    keyHash: hashApiKey(key),
    prefix: randomPart.slice(0, API_KEY_PREFIX_LENGTH),
    lastFour: key.slice(-API_KEY_LAST_FOUR_LENGTH),
  };
}
