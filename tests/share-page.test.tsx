import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router";
import type { NavigateFunction } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/errors";
import { linkRefusalOf } from "../src/api/markets";
import type { NextAction, SharedMarket } from "../src/api/markets";
import type { MyOrganization } from "../src/api/tenants";
import { pickerAskedFor } from "../src/auth/organization-picker";
import { forgetToken, restingToken, restToken, tokenIn } from "../src/share/link";
import { contractHandler, problem, reply, unauthorized, unavailable } from "./support/contract";
import { createFakeOidc, oidcUser } from "./support/fake-oidc";
import type { FakeOidc } from "./support/fake-oidc";
import {
  market,
  MARKET_ID,
  newcomerOidc,
  organization,
  otherOrganization,
  OTHER_TENANT_ID,
  quietHandlers,
  SHARE_TOKEN,
  sharedMarket,
  TENANT_ID,
  tenantAdminOidc,
  traderOidc,
  USER_ID,
} from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const LINK = `/share#${SHARE_TOKEN}`;
const OTHER_TOKEN = "z".repeat(43);
const RESTING_KEY = "chance.share-link";
const typing = () => userEvent.setup({ delay: null });
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });
const strangerOidc = () => oidcUser({ sub: USER_ID, roles: ["trader"], organization: [OTHER_TENANT_ID] });

function Address() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="address">{`${pathname}${search}${hash}`}</output>;
}

/** Shows where the router is, since jsdom has no address bar for a MemoryRouter. */
const router = ({ path, children }: { path: string; children: ReactNode }) => (
  <MemoryRouter initialEntries={[path]}>
    {children}
    <Address />
  </MemoryRouter>
);
const address = () => screen.getByTestId("address").textContent;

beforeEach(() => server.use(...quietHandlers()));

interface Seen {
  body: unknown;
  url: string;
  authorization: string | null;
}

/** What markets answers to the lookups, one after another and the last one again; returns what it was asked. */
function lookupAnswers(...answers: (() => Response)[]): Seen[] {
  const seen: Seen[] = [];
  server.use(
    contractHandler("lookupSharedMarket", ({ body, request }) => {
      seen.push({ body, url: request.url, authorization: request.headers.get("Authorization") });
      return answers[Math.min(seen.length, answers.length) - 1]!();
    }),
  );
  return seen;
}

const shows = (next: NextAction[], overrides: Partial<SharedMarket> = {}) => lookupAnswers(() => reply(200, sharedMarket({ next, ...overrides })));

const refuses = (next: NextAction[], name: string | null = null) =>
  lookupAnswers(() => reply(403, problem(403, "Forbidden", { code: "share_link_not_permitted", detail: "This share link is not meant for you", organization: { name }, next })));

const withStatus = (status: "open" | "closed" | "resolved") => ({ market: { ...sharedMarket().market, status } });

const memberOf = (...items: MyOrganization[]) => server.use(contractHandler("listMyOrganizations", () => reply(200, { items, nextCursor: null, identityPending: false })));

describe("a share link without a session", () => {
  it("shows the market of a link for everyone and offers to sign in or create an account", async () => {
    const seen = shows(["sign_in"]);
    renderApp({ path: LINK, router });

    expect(await heading(market().question)).toBeInTheDocument();
    expect(screen.getByText("Acme Traders")).toBeInTheDocument();
    expect(screen.getByText("Open")).toHaveClass("pill", "pill-open");
    expect(screen.getByText("Everyone who has the link")).toBeInTheDocument();
    expect(screen.getByText("Sign in to trade in this market.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create account" })).toHaveAccessibleDescription(/open the share link there once more/);
    expect(document.title).toBe("Shared market - Chance");

    expect(seen).toEqual([{ body: { token: SHARE_TOKEN }, url: "http://gateway.test/v1/shared-markets/lookup", authorization: null }]);
  });

  it("says that trading has ended before anybody signs in for it", async () => {
    shows(["sign_in"], withStatus("closed"));
    renderApp({ path: LINK, router });
    expect(await screen.findByText("Trading in this market has ended. Sign in to see how it went.")).toBeInTheDocument();
  });

  it("shows nothing of a link that is not for everyone, only that a sign-in tells more", async () => {
    refuses(["sign_in"]);
    renderApp({ path: LINK, router });
    expect(await heading("Sign in to open this link")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByText("Acme Traders")).not.toBeInTheDocument();
  });

  it("says so when the sign-in cannot start", async () => {
    shows(["sign_in"]);
    const oidc = createFakeOidc();
    oidc.signinRedirect.mockRejectedValueOnce(new Error("The identity provider does not answer"));
    renderApp({ oidc, path: LINK, router });
    await typing().click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("The sign-in could not start.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
  });
});

describe("a share link that cannot be opened", () => {
  it.each([
    ["no token", "/share"],
    ["a token cut off", `/share#${SHARE_TOKEN.slice(0, 30)}`],
  ])("asks for the whole link when the address has %s, without a request", async (_case, path) => {
    const seen = shows(["sign_in"]);
    renderApp({ path, router });
    expect(await heading("This page needs a share link")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The address has no share link, or only a part of one.");
    await waitFor(() => expect(address()).toBe("/share"));
    expect(seen).toEqual([]);
  });

  it.each([
    ["a visitor", null],
    ["a member", traderOidc()],
  ])("gives %s one answer for a link that expired, was revoked or never was", async (_who, user) => {
    lookupAnswers(() => reply(404, problem(404, "Not Found", { code: "not_found", detail: "No valid share link has this token" })));
    renderApp({ user, path: LINK, router });
    expect(await heading("This link does not work")).toBeInTheDocument();
    expect(screen.getByText("Ask the person who sent it for a new link.")).toBeInTheDocument();
  });

  it("can be tried again when markets does not answer", async () => {
    const seen = lookupAnswers(
      () => unavailable("database_unavailable", 3),
      () => reply(200, sharedMarket({ next: ["sign_in"] })),
    );
    renderApp({ path: LINK, router });
    expect(await screen.findByText("The link could not be opened")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Try again in about 3 seconds.");
    expect(document.body).not.toHaveTextContent(SHARE_TOKEN);

    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await heading(market().question)).toBeInTheDocument();
    expect(seen).toHaveLength(2);
  });
});

describe("a share link with a session", () => {
  it("lets a trader of the organization open the market, and says whose credits count", async () => {
    const seen = shows(["trade"], { linkType: "members" });
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("You are a member of Acme Traders.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the market" })).toHaveAttribute("href", `/markets/${MARKET_ID}`);
    expect(screen.getByText(/You trade with the credits you have in Acme Traders/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "your wallet" })).toHaveAttribute("href", "/wallet");
    expect(screen.getByText("Members of the organization")).toBeInTheDocument();
    expect(seen[0]?.authorization).toMatch(/^Bearer \S+$/);
  });

  it("tells a tenant admin nothing about credits, who does not trade", async () => {
    shows(["trade"]);
    renderApp({ user: tenantAdminOidc(), path: LINK, router });
    expect(await screen.findByRole("link", { name: "Open the market" })).toBeInTheDocument();
    expect(screen.queryByText(/You trade with the credits/)).not.toBeInTheDocument();
  });

  it("lets a member open a market whose trading has ended", async () => {
    shows([], withStatus("resolved"));
    memberOf(organization());
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("You are a member of Acme Traders. Trading in this market has ended.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the market" })).toBeInTheDocument();
    expect(screen.queryByText(/You trade with the credits/)).not.toBeInTheDocument();
  });

  it.each([
    ["an open", "open", []],
    ["a closed", "closed", [organization({ status: "suspended" })]],
  ] as const)("tells a member of a suspended organization that %s market can only be read", async (_state, status, listed) => {
    shows([], withStatus(status));
    memberOf(...listed);
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("You are a member of Acme Traders. It is suspended by the platform operator, so the market can only be read.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the market" })).toBeInTheDocument();
  });

  it("tells somebody else that a suspended organization takes no new members", async () => {
    shows([]);
    renderApp({ user: newcomerOidc(), path: LINK, router });
    expect(await screen.findByText(/^Acme Traders is suspended by the platform operator and takes no new members\./)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the market" })).not.toBeInTheDocument();
  });

  it("tells a newcomer that the market is for members", async () => {
    shows(["join"]);
    renderApp({ user: newcomerOidc(), path: LINK, router });
    expect(await screen.findByText("The market is for members of Acme Traders, and your session is not in it.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the market" })).not.toBeInTheDocument();
  });

  it("tells a stranger whose market a members' link leads to", async () => {
    refuses(["switch_organization"], "Acme Traders");
    renderApp({ user: strangerOidc(), path: LINK, router });
    expect(await heading("This link is for members only")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The market belongs to Acme Traders, and your session is not in it.");
  });

  it("names the address of the account that a link for chosen people does not list", async () => {
    refuses([]);
    renderApp({ user: newcomerOidc(), path: LINK, router });
    expect(await heading("This link is not for your account")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("ana@example.test is not on the list, or the address is not confirmed yet.");
    expect(screen.getByText("Ask the person who sent it for a link to your address.")).toBeInTheDocument();
  });

  it("does not need a name for the organization", async () => {
    shows(["trade"], { organization: { alias: TENANT_ID, name: null } });
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("You are a member of the organization.")).toBeInTheDocument();
    expect(screen.getByText("Not named")).toBeInTheDocument();
  });
});

describe("the token of a share link", () => {
  /** Everything the tab's storage holds, keys and values. */
  const stored = () => JSON.stringify(Object.entries(sessionStorage));

  /** The page load after the identity provider's answer: a new app in the same tab. */
  function comeBack(user: ReturnType<typeof traderOidc>, returnTo: string): FakeOidc {
    cleanup();
    const oidc = createFakeOidc();
    oidc.signinCallback.mockImplementation(() => {
      oidc.user = Object.assign(user, { state: { returnTo } });
      return Promise.resolve(user);
    });
    renderApp({ oidc, path: "/auth/callback?code=abc&state=xyz", router });
    return oidc;
  }

  it("leaves the address and the history of the browser at once", async () => {
    window.history.replaceState(null, "", `/share?from=mail#${SHARE_TOKEN}`);
    const entries = window.history.length;
    try {
      shows(["sign_in"]);
      renderApp({ router: ({ children }) => <BrowserRouter>{children}</BrowserRouter> });
      expect(await heading(market().question)).toBeInTheDocument();
      expect(window.location.href).toBe(`${window.location.origin}/share?from=mail`);
      expect(window.history.length).toBe(entries);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it.each([
    ["Sign in", {}],
    ["Create account", { prompt: "create" }],
  ])("comes through '%s' in the tab's storage, not in the sign-in, and is gone from there on the next page", async (button, extra) => {
    shows(["sign_in"]);
    const before = renderApp({ path: LINK, router });
    await typing().click(await screen.findByRole("button", { name: button }));
    expect(before.signinRedirect).toHaveBeenCalledExactlyOnceWith({ state: { returnTo: "/share" }, ...extra });
    expect(sessionStorage.getItem(RESTING_KEY)).toBe(SHARE_TOKEN);
    expect(sessionStorage.getItem("chance.return-to")).toBe("/share");

    const seen = shows(["trade"]);
    server.use(contractHandler("getMarket", () => reply(200, market())));
    comeBack(traderOidc(), "/share");
    const open = await screen.findByRole("link", { name: "Open the market" });
    expect(seen.map(({ body }) => body)).toEqual([{ token: SHARE_TOKEN }]);
    expect(address()).toBe("/share");

    await typing().click(open);
    await waitFor(() => expect(address()).toBe(`/markets/${MARKET_ID}`));
    await waitFor(() => expect(stored()).not.toContain(SHARE_TOKEN));
    expect(localStorage).toHaveLength(0);
  });

  it("survives a reload of the page", async () => {
    shows(["sign_in"]);
    renderApp({ path: LINK, router });
    await heading(market().question);
    cleanup();
    renderApp({ path: "/share", router });
    expect(await heading(market().question)).toBeInTheDocument();
  });

  it("is forgotten when the tab goes on with another page instead of the sign-in", async () => {
    restToken(SHARE_TOKEN);
    renderApp({ user: traderOidc(), path: "/profile", router });
    await heading("Profile");
    expect(restingToken()).toBeNull();
  });

  it("survives a session that ends while the page is open", async () => {
    const seen = lookupAnswers(
      () => unauthorized(),
      () => unauthorized(),
      () => reply(200, sharedMarket({ next: ["sign_in"] })),
    );
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(oidc.removeUser).toHaveBeenCalled();
    expect(seen.at(-1)).toMatchObject({ body: { token: SHARE_TOKEN }, authorization: null });
  });

  it("brings a sign-in that failed back to the link", async () => {
    restToken(SHARE_TOKEN);
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error("The login was refused"));
    renderApp({ oidc, path: "/auth/callback?error=access_denied&state=xyz", router });
    await typing().click(await screen.findByRole("button", { name: "Sign in again" }));
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith({ state: { returnTo: "/share" } });
    expect(restingToken()).toBe(SHARE_TOKEN);
  });

  it("gives way to another link opened in the same tab, also to a broken one", async () => {
    const seen = shows(["sign_in"]);
    let navigate!: NavigateFunction;
    renderApp({ path: LINK, router, onNavigate: (to) => (navigate = to) });
    await heading(market().question);

    await act(() => navigate(`/share#${OTHER_TOKEN}`));
    await waitFor(() => expect(seen.map(({ body }) => body)).toEqual([{ token: SHARE_TOKEN }, { token: OTHER_TOKEN }]));
    expect(address()).toBe("/share");
    expect(restingToken()).toBe(OTHER_TOKEN);

    await act(() => navigate("/share#half"));
    expect(await heading("This page needs a share link")).toBeInTheDocument();
    expect(restingToken()).toBeNull();
  });

  it("is not lost to the organization picker, which has nothing to ask on this page", async () => {
    shows(["trade"]);
    memberOf(organization(), otherOrganization());
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: newcomerOidc(), path: LINK, router, onNavigate: (to) => (navigate = to) });
    await screen.findByRole("combobox", { name: "Organization" });
    await settled();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    expect(pickerAskedFor(USER_ID)).toBe(false);

    await act(() => navigate("/profile"));
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith({ state: { returnTo: "/profile" } }));
  });

  it("is read only when it is whole, and works without the tab's storage", () => {
    expect(tokenIn(`#${SHARE_TOKEN}`)).toBe(SHARE_TOKEN);
    expect(tokenIn(`#${SHARE_TOKEN}.`)).toBeNull();
    sessionStorage.setItem(RESTING_KEY, "<script>");
    expect(restingToken()).toBeNull();

    const refuse = () => {
      throw new DOMException("The operation is insecure", "SecurityError");
    };
    const spies = [vi.spyOn(Storage.prototype, "getItem"), vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(Storage.prototype, "removeItem")];
    spies.forEach((spy) => spy.mockImplementation(refuse));
    try {
      expect(() => restToken(SHARE_TOKEN)).not.toThrow();
      expect(() => forgetToken()).not.toThrow();
      expect(restingToken()).toBeNull();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});

describe("the refusal of a link", () => {
  it("is read from the problem's own members, whatever their shape", () => {
    expect(linkRefusalOf(new Error("no"))).toBeNull();
    const refusal = (extensions: Record<string, unknown>) => linkRefusalOf(new ApiError({ status: 403, type: "about:blank", title: "Forbidden", code: "share_link_not_permitted", extensions }));
    expect(refusal({ organization: { name: "Acme" }, next: ["switch_organization", "fly"] })).toEqual({ organization: "Acme", next: ["switch_organization"] });
    expect(refusal({ organization: null, next: "sign_in" })).toEqual({ organization: null, next: [] });
    expect(refusal({})).toEqual({ organization: null, next: [] });
  });
});
