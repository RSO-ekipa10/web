import { createContext, use } from "react";
import type { AppConfig } from "./types";

/** Filled once from /config.json at start; components read it with useConfig(). */
export const ConfigContext = createContext<AppConfig | null>(null);

export function useConfig(): AppConfig {
  const config = use(ConfigContext);
  if (config === null) throw new Error("useConfig must be used inside the app's ConfigContext");
  return config;
}
