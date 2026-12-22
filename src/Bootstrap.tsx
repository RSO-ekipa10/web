import { useEffect, useState } from "react";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { createUserManager } from "./auth/oidc";
import type { OidcClient } from "./auth/oidc";
import { PublicFrame } from "./components/PublicFrame";
import { StatusMessage } from "./components/StatusMessage";
import { loadConfig } from "./config/runtime-config";
import type { AppConfig } from "./config/types";

type Startup = { phase: "loading" } | { phase: "ready"; config: AppConfig; manager: OidcClient } | { phase: "failed"; reason: string };

interface BootstrapProps {
  /** The defaults read /config.json and build the real OIDC client; tests hand in their own. */
  load?: () => Promise<AppConfig>;
  createManager?: (config: AppConfig) => OidcClient;
}

// Defined once, outside the component: as default props they are dependencies of the effect.
const loadFromServer = () => loadConfig();
const realManager = (config: AppConfig): OidcClient => createUserManager(config);

function StartFailure({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <section className="card">
      <h1>The app cannot start</h1>
      <div role="alert" className="problem">
        <p className="problem-title">The configuration is missing or wrong.</p>
        <p>{reason}</p>
      </div>
      <button type="button" className="button" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}

/** Reads the configuration, builds the OIDC client from it, then starts the app. A bad configuration ends here. */
export function Bootstrap({ load = loadFromServer, createManager = realManager }: BootstrapProps) {
  const [startup, setStartup] = useState<Startup>({ phase: "loading" });
  const [attempt, setAttempt] = useState(1);
  const retry = () => {
    setStartup({ phase: "loading" });
    setAttempt(attempt + 1);
  };

  useEffect(() => {
    let current = true;
    load()
      .then((config) => {
        if (current) setStartup({ phase: "ready", config, manager: createManager(config) });
      })
      .catch((error: unknown) => {
        if (current) setStartup({ phase: "failed", reason: error instanceof Error ? error.message : "The configuration could not be read." });
      });
    return () => {
      current = false;
    };
  }, [load, createManager, attempt]);

  if (startup.phase === "ready") {
    return (
      <BrowserRouter>
        <App config={startup.config} manager={startup.manager} />
      </BrowserRouter>
    );
  }
  return <PublicFrame>{startup.phase === "failed" ? <StartFailure reason={startup.reason} onRetry={retry} /> : <StatusMessage>Loading...</StatusMessage>}</PublicFrame>;
}
