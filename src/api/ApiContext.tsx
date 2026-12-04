import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import { useAuth } from "../auth/AuthContext";
import { useConfig } from "../config/ConfigContext";
import { createApiClient } from "./client";
import type { ApiClient } from "./types";

export const ApiContext = createContext<ApiClient | null>(null);

/** The signed-in user's API client: its token comes from the session, and a 401 that stays ends the session. */
export function ApiProvider({ children, fetchImpl }: { children: ReactNode; fetchImpl?: typeof fetch }) {
  const { apiBase } = useConfig();
  const { getAccessToken, refreshSession, expireSession } = useAuth();
  const client = useMemo(
    () => createApiClient({ baseUrl: apiBase, getAccessToken, refreshSession, onUnauthorized: () => void expireSession(), ...(fetchImpl ? { fetchImpl } : {}) }),
    [apiBase, getAccessToken, refreshSession, expireSession, fetchImpl],
  );
  return <ApiContext value={client}>{children}</ApiContext>;
}

export function useApi(): ApiClient {
  const client = useContext(ApiContext);
  if (client === null) throw new Error("useApi must be used inside <ApiProvider>");
  return client;
}
