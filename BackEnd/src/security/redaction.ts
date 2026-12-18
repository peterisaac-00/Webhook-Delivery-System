/**
 * D19 log redaction for credential-shaped values. The structured logger in
 * `logging/logger.ts` applies these same rules to message strings and every
 * plain log field, while its serializers/field redaction also remove whole
 * headers, secrets, and payload-like values.
 *
 * The generated formats are fixed by D3/D4, so the patterns are exact:
 *   - signing secrets: `whsec_` + 43 base64url characters
 *   - user API keys:  `whk_` + 43 base64url characters
 *
 * Authorization and bootstrap header values are matched by shape because their
 * contents are supplied by the environment.
 */
export const REDACTED_VALUE = "[REDACTED]";

const SIGNING_SECRET_PATTERN =
  /(?<![A-Za-z0-9_-])whsec_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
const API_KEY_PATTERN =
  /(?<![A-Za-z0-9_-])whk_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
const BEARER_PATTERN = /\bBearer\s+[^\s,;"']+/gi;
const BOOTSTRAP_HEADER_PATTERN =
  /\bX-Bootstrap-Key\s*[:=]\s*["']?[^\s,;"'}]+["']?/gi;

/**
 * Replaces every recognised credential in a free-form message. It is safe to
 * call on messages that contain no secrets and preserves all other text.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(SIGNING_SECRET_PATTERN, REDACTED_VALUE)
    .replace(API_KEY_PATTERN, REDACTED_VALUE)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED_VALUE}`)
    .replace(BOOTSTRAP_HEADER_PATTERN, `X-Bootstrap-Key: ${REDACTED_VALUE}`);
}
