const STORAGE_KEY = "wds.dashboard.apiKey";

/**
 * The user API key lives in sessionStorage: it survives reloads in the same
 * browser tab and disappears when the tab closes. Every storage access is
 * guarded because private browsing modes can throw on write.
 */
export function getStoredApiKey(): string | null {
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    return value === null || value.trim() === "" ? null : value;
  } catch {
    return null;
  }
}

export function setStoredApiKey(key: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, key);
  } catch {
    // The in-memory auth state still works for this page view.
  }
}

export function clearStoredApiKey(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
