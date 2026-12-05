import { describe, expect, it } from "vitest";

import {
  BOOTSTRAP_API_KEY_ENV,
  BootstrapKeyError,
  readBootstrapApiKey,
  verifyBootstrapApiKey,
} from "../../src/auth/bootstrap-key";

const VALID_KEY = "a".repeat(43);

describe("readBootstrapApiKey", () => {
  it("returns a configured high-entropy key", () => {
    expect(readBootstrapApiKey({ [BOOTSTRAP_API_KEY_ENV]: VALID_KEY })).toBe(
      VALID_KEY,
    );
  });

  it("trims surrounding whitespace", () => {
    expect(
      readBootstrapApiKey({ [BOOTSTRAP_API_KEY_ENV]: `  ${VALID_KEY}  ` }),
    ).toBe(VALID_KEY);
  });

  it("rejects a missing key", () => {
    expect(() => readBootstrapApiKey({})).toThrow(BootstrapKeyError);
  });

  it("rejects a short key", () => {
    expect(() =>
      readBootstrapApiKey({ [BOOTSTRAP_API_KEY_ENV]: "too-short" }),
    ).toThrow(BootstrapKeyError);
  });
});

describe("verifyBootstrapApiKey", () => {
  it("accepts only the configured key", () => {
    expect(verifyBootstrapApiKey(VALID_KEY, VALID_KEY)).toBe(true);
    expect(verifyBootstrapApiKey(`${VALID_KEY}x`, VALID_KEY)).toBe(false);
    expect(verifyBootstrapApiKey(VALID_KEY.slice(0, -1), VALID_KEY)).toBe(false);
    expect(verifyBootstrapApiKey("", VALID_KEY)).toBe(false);
  });
});
