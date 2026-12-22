import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ApiProvider, useApi } from "../src/api/ApiContext";
import { ApiError } from "../src/api/errors";
import { AuthProvider } from "../src/auth/AuthContext";
import { Bootstrap } from "../src/Bootstrap";
import { ConfigContext, useConfig } from "../src/config/ConfigContext";
import { ConfigError } from "../src/config/runtime-config";
import type { AppConfig } from "../src/config/types";
import { contractHandler, reply, unauthorized } from "./support/contract";
import { createFakeOidc, oidcUser } from "./support/fake-oidc";
import { server } from "./support/server";
import { TEST_CONFIG } from "./support/render";

const loaded = () => Promise.resolve(TEST_CONFIG);

describe("Bootstrap", () => {
  it("shows a loading line, then the app with the configuration it read", async () => {
    const oidc = createFakeOidc();
    const createManager = vi.fn(() => oidc.client);
    render(<Bootstrap load={loaded} createManager={createManager} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading...");
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(createManager).toHaveBeenCalledWith(TEST_CONFIG);
  });

  it("builds the real OIDC client when it is given none", async () => {
    render(<Bootstrap load={loaded} />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("stops with the reason of a wrong configuration", async () => {
    render(<Bootstrap load={() => Promise.reject(new ConfigError('config.json: "issuer" is required'))} />);
    expect(await screen.findByRole("heading", { name: "The app cannot start" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent('config.json: "issuer" is required');
  });

  it("reads the configuration again on request", async () => {
    const load = vi.fn(loaded).mockRejectedValueOnce(new ConfigError("config.json could not be loaded: the server did not answer"));
    render(<Bootstrap load={load} createManager={() => createFakeOidc().client} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("stops with a general reason when the failure is no Error", async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a rejection that is no Error is the case under test
    render(<Bootstrap load={() => Promise.reject("broken")} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The configuration could not be read.");
  });

  it("stops when the OIDC client cannot be built from the configuration", async () => {
    const createManager = () => {
      throw new Error("The issuer is not usable");
    };
    render(<Bootstrap load={loaded} createManager={createManager} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The issuer is not usable");
  });

  it("reads /config.json by default", async () => {
    // jsdom's page has no server behind it, so the default fetch fails like an unreachable one.
    render(<Bootstrap />);
    expect(await screen.findByRole("alert")).toHaveTextContent("config.json could not be loaded");
  });

  it("drops a configuration that arrives after it went away", async () => {
    let arrive: (config: AppConfig) => void = () => undefined;
    const createManager = vi.fn(() => createFakeOidc().client);
    const view = render(<Bootstrap load={() => new Promise((resolve) => (arrive = resolve))} createManager={createManager} />);
    view.unmount();
    arrive(TEST_CONFIG);
    await Promise.resolve();
    expect(createManager).not.toHaveBeenCalled();
  });

  it("drops a failure that arrives after it went away", async () => {
    let fail: (error: Error) => void = () => undefined;
    const view = render(<Bootstrap load={() => new Promise((_resolve, reject) => (fail = reject))} />);
    view.unmount();
    fail(new ConfigError("too late"));
    await Promise.resolve();
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe("ConfigContext", () => {
  function ClientId() {
    return <p>{useConfig().clientId}</p>;
  }

  it("hands the configuration to the components", () => {
    render(
      <ConfigContext value={{ ...TEST_CONFIG, clientId: "web-test" }}>
        <ClientId />
      </ConfigContext>,
    );
    expect(screen.getByText("web-test")).toBeInTheDocument();
  });

  it("is required", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(() => render(<ClientId />)).toThrow("useConfig must be used inside the app's ConfigContext");
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("ApiProvider", () => {
  /** Asks GET /v1/me on a click and shows the answer or the problem's title. */
  function Probe() {
    const api = useApi();
    const [shown, setShown] = useState("");
    const ask = () =>
      api.get<{ userId: string }>("/v1/me").then(
        (me) => setShown(`user ${me.userId}`),
        (error: unknown) => setShown(error instanceof ApiError ? error.title : "failed"),
      );
    return (
      <>
        <button onClick={() => void ask()}>Ask</button>
        <output>{shown}</output>
      </>
    );
  }

  function renderProbe(oidc = createFakeOidc(oidcUser({ sub: "u-1" })), fetchImpl?: typeof fetch) {
    render(
      <MemoryRouter>
        <ConfigContext value={TEST_CONFIG}>
          <AuthProvider manager={oidc.client}>
            <ApiProvider {...(fetchImpl ? { fetchImpl } : {})}>
              <Probe />
            </ApiProvider>
          </AuthProvider>
        </ConfigContext>
      </MemoryRouter>,
    );
    return oidc;
  }

  const me = { userId: "u-1", tenantId: null, role: null, tenantStatus: null, tokenTenantId: null, tokenNeedsRefresh: false, identityPending: false };

  it("calls the gateway with the session's access token", async () => {
    const oidc = createFakeOidc(oidcUser({ sub: "u-1" }));
    const seen: (string | null)[] = [];
    server.use(
      contractHandler("getMe", ({ request }) => {
        seen.push(request.headers.get("Authorization"));
        return reply(200, me);
      }),
    );
    renderProbe(oidc);

    await userEvent.click(await screen.findByRole("button", { name: "Ask" }));

    expect(await screen.findByText("user u-1")).toBeInTheDocument();
    expect(seen).toEqual([`Bearer ${oidc.user?.access_token ?? ""}`]);
  });

  it("ends the session when the gateway keeps refusing the token", async () => {
    server.use(contractHandler("getMe", () => unauthorized()));
    const oidc = renderProbe();
    oidc.signinSilent.mockResolvedValue(oidcUser({ sub: "u-1" }));

    await userEvent.click(await screen.findByRole("button", { name: "Ask" }));

    expect(await screen.findByText("Unauthorized")).toBeInTheDocument();
    expect(oidc.signinSilent).toHaveBeenCalledOnce();
    expect(oidc.removeUser).toHaveBeenCalled();
  });

  it("takes another fetch, for the tests of the pages", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(JSON.stringify(me), { headers: { "Content-Type": "application/json" } })));
    renderProbe(undefined, fetchImpl);
    await userEvent.click(await screen.findByRole("button", { name: "Ask" }));
    expect(await screen.findByText("user u-1")).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("is required by useApi", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow("useApi must be used inside <ApiProvider>");
  });
});
