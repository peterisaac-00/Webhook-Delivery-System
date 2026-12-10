import { describe, expect, it } from "vitest";

import { generateApiKey } from "../../src/auth/api-key";
import { generateSigningSecret } from "../../src/endpoints/signing-secret";
import {
  REDACTED_VALUE,
  redactSecrets,
} from "../../src/security/redaction";

describe("redactSecrets", () => {
  it("redacts a generated signing secret wherever it appears", () => {
    const secret = generateSigningSecret();
    const message = `signing failed for ${secret} after retry`;

    const redacted = redactSecrets(message);

    expect(redacted).toBe(`signing failed for ${REDACTED_VALUE} after retry`);
    expect(redacted).not.toContain(secret);
  });

  it("redacts generated user API keys", () => {
    const { key } = generateApiKey();
    const message = `authentication failed for "${key}"`;

    expect(redactSecrets(message)).toBe(
      `authentication failed for "${REDACTED_VALUE}"`,
    );
  });

  it("redacts secrets that end in a base64url dash or underscore", () => {
    const dashSecret = `whsec_${"A".repeat(42)}-`;
    const underscoreKey = `whk_${"B".repeat(42)}_`;
    const message = `first ${dashSecret} second ${underscoreKey} end`;

    expect(redactSecrets(message)).toBe(
      `first ${REDACTED_VALUE} second ${REDACTED_VALUE} end`,
    );
  });

  it("redacts bearer tokens and X-Bootstrap-Key values", () => {
    const message =
      'Authorization: Bearer abc.def-123, X-Bootstrap-Key: "admin-key-value"';

    const redacted = redactSecrets(message);

    expect(redacted).toBe(
      `Authorization: Bearer ${REDACTED_VALUE}, X-Bootstrap-Key: ${REDACTED_VALUE}`,
    );
  });

  it("redacts every credential in a multi-line message", () => {
    const first = generateSigningSecret();
    const second = generateSigningSecret();
    const { key } = generateApiKey();
    const message = [
      `endpoint A secret ${first}`,
      `endpoint B secret ${second}`,
      `api key ${key}`,
    ].join("\n");

    const redacted = redactSecrets(message);

    expect(redacted).not.toContain(first);
    expect(redacted).not.toContain(second);
    expect(redacted).not.toContain(key);
    expect(redacted).toContain(`endpoint A secret ${REDACTED_VALUE}`);
    expect(redacted).toContain(`endpoint B secret ${REDACTED_VALUE}`);
    expect(redacted).toContain(`api key ${REDACTED_VALUE}`);
  });

  it("leaves ordinary messages untouched", () => {
    const message = "Delivery job 123 failed after 5 attempts; status 500";

    expect(redactSecrets(message)).toBe(message);
  });

  it("does not treat a short lookalike marker as a secret", () => {
    const message = "whsec_not-a-real-secret and whk_short";

    expect(redactSecrets(message)).toBe(message);
  });
});
