import { render } from "@testing-library/react";
import type { User } from "oidc-client-ts";
import { MemoryRouter } from "react-router";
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
}

/** The whole app at one address with a fake identity provider, which it returns for the test to inspect. */
export function renderApp({ user = null, path = "/", config = TEST_CONFIG, oidc = createFakeOidc(user) }: RenderAppOptions = {}): FakeOidc {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App config={config} manager={oidc.client} />
    </MemoryRouter>,
  );
  return oidc;
}
