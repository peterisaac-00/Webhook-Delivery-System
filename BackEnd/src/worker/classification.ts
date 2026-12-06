/**
 * D11/D27 result classifier. It lives in one place so the API, worker, and
 * tests cannot disagree about what a response means.
 *
 *   2xx                                  -> success
 *   408, 425, 429, 5xx, network, timeout -> retryable
 *   every other status (including 3xx)   -> terminal
 */
export type AttemptClassification = "success" | "retryable" | "terminal";

export function classifyHttpStatus(statusCode: number): AttemptClassification {
  if (statusCode >= 200 && statusCode <= 299) {
    return "success";
  }

  if (statusCode === 408 || statusCode === 425 || statusCode === 429) {
    return "retryable";
  }

  if (statusCode >= 500 && statusCode <= 599) {
    return "retryable";
  }

  // 1xx, 3xx, and the remaining 4xx responses are terminal. Redirects are not
  // followed in v1, so a 3xx is a terminal failure and never retried (D25).
  return "terminal";
}
