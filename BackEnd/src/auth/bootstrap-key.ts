import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The bootstrap admin key is env-only (D6). It is never stored in the
 * database and authorizes only `/api/v1/api-keys`.
 */
export const BOOTSTRAP_API_KEY_ENV = "BOOTSTRAP_API_KEY";
export const BOOTSTRAP_API_KEY_MIN_LENGTH = 32;

export class BootstrapKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapKeyError";
  }
}

/**
 * Reads and validates the bootstrap key from the environment. The key must be
 * a high-entropy string; a 32-byte base64url value is 43 characters long.
 */
export function readBootstrapApiKey(env: NodeJS.ProcessEnv = process.env): string {
  const value = (env[BOOTSTRAP_API_KEY_ENV] ?? "").trim();

  if (value.length < BOOTSTRAP_API_KEY_MIN_LENGTH) {
    throw new BootstrapKeyError(
      `${BOOTSTRAP_API_KEY_ENV} must be set to a high-entropy string of at least ${BOOTSTRAP_API_KEY_MIN_LENGTH} characters`,
    );
  }

  return value;
}

/**
 * Compares a supplied bootstrap key with the configured one in constant time
 * (D6). Both values are hashed first so the comparison is also independent of
 * input length.
 */
export function verifyBootstrapApiKey(candidate: string, expected: string): boolean {
  const candidateDigest = createHash("sha256").update(candidate, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();

  return timingSafeEqual(candidateDigest, expectedDigest);
}
