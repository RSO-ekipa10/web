import { render } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import type { User } from "oidc-client-ts";
import { MemoryRouter, useNavigate } from "react-router";
import type { NavigateFunction } from "react-router";
import { App } from "../../src/App";
import type { AppConfig } from "../../src/config/types";
import { API_BASE } from "./contract";
import { createFakeOidc } from "./fake-oidc";
import type { FakeOidc } from "./fake-oidc";

export const TEST_CONFIG: AppConfig = {
  issuer: "http://login.test/realms/chance",
  clientId: "web",
  // The address the mock API of tests/support/contract.ts answers at.
  apiBase: API_BASE,
  depositSuccessPath: "/deposits/success",
  depositCancelPath: "/deposits/cancelled",
};

interface RenderAppOptions {
  /** The stored session; ignored when oidc is given. */
  user?: User | null;
  path?: string;
  config?: AppConfig;
  oidc?: FakeOidc;
  /** Under StrictMode, which runs every effect twice, as the development build does. */
  strict?: boolean;
  /** Gets the router's navigate, for moves the app has no link for: Back, or a page opened with state. */
  onNavigate?: (navigate: NavigateFunction) => void;
}

function NavigateProbe({ onNavigate }: { onNavigate: (navigate: NavigateFunction) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    onNavigate(navigate);
  }, [navigate, onNavigate]);
  return null;
}

/** The whole app at one address with a fake identity provider, which it returns for the test to inspect. */
export function renderApp({ user = null, path = "/", config = TEST_CONFIG, oidc = createFakeOidc(user), strict = false, onNavigate }: RenderAppOptions = {}): FakeOidc {
  const app = (
    <MemoryRouter initialEntries={[path]}>
      <App config={config} manager={oidc.client} />
      {onNavigate ? <NavigateProbe onNavigate={onNavigate} /> : null}
    </MemoryRouter>
  );
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  return oidc;
}
