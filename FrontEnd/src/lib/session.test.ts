import { describe, expect, it, vi } from "vitest";

import {
  clearStoredApiKey,
  getStoredApiKey,
  setStoredApiKey,
} from "./session";

describe("session key storage", () => {
  it("returns null when no key is stored", () => {
    expect(getStoredApiKey()).toBeNull();
  });

  it("stores and clears a key in sessionStorage", () => {
    setStoredApiKey("whk_abc");
    expect(getStoredApiKey()).toBe("whk_abc");
    expect(sessionStorage.getItem("wds.dashboard.apiKey")).toBe("whk_abc");

    clearStoredApiKey();
    expect(getStoredApiKey()).toBeNull();
    expect(sessionStorage.getItem("wds.dashboard.apiKey")).toBeNull();
  });

  it("treats an empty or whitespace value as missing", () => {
    sessionStorage.setItem("wds.dashboard.apiKey", "   ");
    expect(getStoredApiKey()).toBeNull();
  });

  it("does not throw when storage access is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });

    try {
      expect(getStoredApiKey()).toBeNull();
      expect(() => setStoredApiKey("whk_abc")).not.toThrow();
      expect(() => clearStoredApiKey()).not.toThrow();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
