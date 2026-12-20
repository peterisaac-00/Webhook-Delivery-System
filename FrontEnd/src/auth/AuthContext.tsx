import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";

import { api, UNAUTHORIZED_EVENT } from "../lib/api";
import {
  clearStoredApiKey,
  getStoredApiKey,
  setStoredApiKey,
} from "../lib/session";

interface AuthContextValue {
  apiKey: string | null;
  isAuthenticated: boolean;
  connect: (apiKey: string) => Promise<void>;
  disconnect: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setApiKey] = useState<string | null>(() => getStoredApiKey());
  const queryClient = useQueryClient();

  useEffect(() => {
    const handleUnauthorized = () => {
      clearStoredApiKey();
      queryClient.clear();
      setApiKey(null);
    };

    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, [queryClient]);

  const connect = useCallback(
    async (rawKey: string) => {
      const key = rawKey.trim();
      if (key === "") {
        throw new Error("Enter your API key.");
      }
      // Validate before storing so a wrong key never replaces the session.
      await api.listEndpoints({ limit: 1 }, key);
      setStoredApiKey(key);
      queryClient.clear();
      setApiKey(key);
    },
    [queryClient],
  );

  const disconnect = useCallback(() => {
    clearStoredApiKey();
    queryClient.clear();
    setApiKey(null);
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      apiKey,
      isAuthenticated: apiKey !== null,
      connect,
      disconnect,
    }),
    [apiKey, connect, disconnect],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return context;
}
