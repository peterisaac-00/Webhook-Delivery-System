import { describe, expect, it } from "vitest";

import { classifyHttpStatus } from "../../src/worker/classification";

describe("classifyHttpStatus", () => {
  it.each([200, 201, 202, 204, 299])("classifies %i as success", (status) => {
    expect(classifyHttpStatus(status)).toBe("success");
  });

  it.each([
    300, 301, 302, 303, 304, 307, 308, 399, 400, 401, 403, 404, 409, 422, 499,
  ])("classifies %i as terminal", (status) => {
    expect(classifyHttpStatus(status)).toBe("terminal");
  });

  it.each([408, 425, 429, 500, 502, 503, 504, 599])(
    "classifies %i as retryable",
    (status) => {
      expect(classifyHttpStatus(status)).toBe("retryable");
    },
  );
});
