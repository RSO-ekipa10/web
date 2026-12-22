import { render } from "@testing-library/react";
import { StrictMode, useEffect, useMemo, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import type { User } from "oidc-client-ts";
import { createPath, MemoryRouter, parsePath, Router, useNavigate } from "react-router";
import type { Location, NavigateFunction, Navigator, To } from "react-router";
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
  /** In place of the MemoryRouter, such as heldRouter()'s. */
  router?: ComponentType<{ path: string; children: ReactNode }>;
}

const InMemory = ({ path, children }: { path: string; children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;

/** A router whose moves arrive only after release(): what a slow render of the next page looks like to the rest. */
export function heldRouter() {
  let held: (() => void)[] | null = [];
  function HeldRouter({ path, children }: { path: string; children: ReactNode }) {
    const [location, setLocation] = useState<Partial<Location>>({ ...parsePath(path), key: "first" });
    const navigator = useMemo<Navigator>(() => {
      let moves = 0;
      const move = (to: To, state?: unknown) => {
        const next = { ...(typeof to === "string" ? parsePath(to) : to), state, key: `move-${++moves}` };
        if (held) held.push(() => setLocation(next));
        else setLocation(next);
      };
      return { createHref: (to) => (typeof to === "string" ? to : createPath(to)), go: () => undefined, push: move, replace: move };
    }, []);
    return (
      <Router location={location} navigator={navigator}>
        {children}
      </Router>
    );
  }
  const release = () => {
    const moves = held ?? [];
    held = null;
    moves.forEach((apply) => apply());
  };
  return { router: HeldRouter, release };
}

function NavigateProbe({ onNavigate }: { onNavigate: (navigate: NavigateFunction) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    onNavigate(navigate);
  }, [navigate, onNavigate]);
  return null;
}

/** The whole app at one address with a fake identity provider, which it returns for the test to inspect. */
export function renderApp({ user = null, path = "/", config = TEST_CONFIG, oidc = createFakeOidc(user), strict = false, onNavigate, router: InRouter = InMemory }: RenderAppOptions = {}): FakeOidc {
  const app = (
    <InRouter path={path}>
      <App config={config} manager={oidc.client} />
      {onNavigate ? <NavigateProbe onNavigate={onNavigate} /> : null}
    </InRouter>
  );
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  return oidc;
}
