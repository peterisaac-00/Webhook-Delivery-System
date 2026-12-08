/**
 * Fixed 32-byte AES-256-GCM master key for test fixtures. It is only a test
 * value: production reads `SECRET_ENCRYPTION_KEY` from the environment.
 */
export const TEST_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a);
