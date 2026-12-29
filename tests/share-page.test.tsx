import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router";
import type { NavigateFunction } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/errors";
import { linkRefusalOf } from "../src/api/markets";
import type { NextAction, SharedMarket } from "../src/api/markets";
import type { MyOrganization, ShareJoinResponse } from "../src/api/tenants";
import { pickerAskedFor } from "../src/auth/organization-picker";
import { ORGANIZATIONS_SOON_WAIT_MS } from "../src/organizations/OrganizationsContext";
import { forgetToken, restingToken, restToken, tokenIn } from "../src/share/link";
import { useFakeClock } from "./support/clock";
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
  platformAdminOidc,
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

/** What tenants answers to the joins, as lookupAnswers(); returns the bodies it was sent. */
function joinAnswers(...answers: (() => Response)[]): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    contractHandler("joinByShareLink", ({ body }) => {
      bodies.push(body);
      return answers[Math.min(bodies.length, answers.length) - 1]!();
    }),
  );
  return bodies;
}

const GLOBEX = { alias: OTHER_TENANT_ID, name: "Globex" };
const joinedGlobex = (joined: boolean): ShareJoinResponse => ({ ...GLOBEX, tenantId: OTHER_TENANT_ID, marketId: MARKET_ID, role: "trader", joined });
/** The sign-in that moves the session into Globex. */
const intoGlobex = (returnTo: string) => ({ state: { returnTo, switchTo: GLOBEX }, scope: `openid profile email chance-organization:${OTHER_TENANT_ID}` });
const READY = `/share/ready?organization=${OTHER_TENANT_ID}&market=${MARKET_ID}`;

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

  it.each([
    ["is none", "share_link_members_only"],
    ["cannot become one of a suspended organization", "tenant_suspended"],
  ])("sends somebody who %s to the tenant admins when the link is for members", async (_why, code) => {
    refuses(["switch_organization"], "Acme Traders");
    const asked = joinAnswers(() => reply(403, problem(403, "Forbidden", { code })));
    renderApp({ user: strangerOidc(), path: LINK, router });
    expect(await heading("This link is for members only")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The market belongs to Acme Traders, and you are not a member.");
    expect(screen.getByRole("link", { name: "join with it" })).toHaveAttribute("href", "/join");
    expect(asked).toEqual([{ token: SHARE_TOKEN }]);
  });

  it("asks nobody but tenants whether the caller is a member, and nothing for a link for chosen people", async () => {
    refuses([]);
    const asked = joinAnswers(() => reply(200, joinedGlobex(false)));
    renderApp({ user: strangerOidc(), path: LINK, router });
    await heading("This link is not for your account");
    expect(asked).toEqual([]);
  });

  it.each([
    ["ended meanwhile", () => reply(404, problem(404, "Not Found", { code: "share_link_not_found" })), "This link does not work"],
    ["cannot be checked", () => unavailable("market_service_unavailable"), "Shared market"],
  ])("tells a stranger when a members' link %s", async (_what, answer, title) => {
    refuses(["switch_organization"], "Acme Traders");
    joinAnswers(answer);
    renderApp({ user: strangerOidc(), path: LINK, router });
    expect(await heading(title)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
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

describe("a share link of an organization the session is not in", () => {
  const joinButton = () => screen.findByRole("button", { name: "Join Globex and open the market" });

  /** The list without Globex until tenants took the join; the identity provider lacks it for the first `pending` reads. */
  function joining({ before = [organization()], pending = 0 }: { before?: MyOrganization[]; pending?: number } = {}) {
    let reads = 0;
    const bodies = joinAnswers(() => reply(200, joinedGlobex(true)));
    server.use(
      contractHandler("listMyOrganizations", () => {
        const joined = bodies.length > 0;
        if (joined) reads += 1;
        return reply(200, { items: joined ? [...before, otherOrganization({ role: "trader" })] : before, nextCursor: null, identityPending: joined && reads <= pending });
      }),
    );
    return bodies;
  }

  it.each([
    ["a member of another organization", traderOidc(), [organization()]],
    ["a newcomer without an organization", newcomerOidc(), []],
  ])("lets %s join, waits for the identity provider and signs in on the way to the market", async (_who, user, before) => {
    useFakeClock();
    shows(["join"], { organization: GLOBEX });
    const bodies = joining({ before, pending: 1 });
    const oidc = renderApp({ user, path: LINK, router });

    await typing().click(await joinButton());
    expect(await screen.findByText("You joined Globex as Trader.")).toBeInTheDocument();
    expect(await screen.findByText(/Globex is still being set up at the identity provider/)).toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    expect(bodies).toEqual([{ token: SHARE_TOKEN }]);
    // Used: from here on the market's id is enough.
    await waitFor(() => expect(restingToken()).toBeNull());

    await act(() => vi.advanceTimersByTimeAsync(ORGANIZATIONS_SOON_WAIT_MS));
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex(READY)));
  });

  it("starts only the move, not the organization picker, when the token names none of two memberships", async () => {
    shows(["join"], { organization: GLOBEX });
    joining({ before: [organization()] });
    const oidc = renderApp({ user: newcomerOidc(), path: LINK, router });
    await typing().click(await joinButton());
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalled());
    await settled();
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex(READY));
  });

  it("goes on to the market from the switch it offers when the user turned out to be a member already", async () => {
    shows(["join"], { organization: GLOBEX });
    joinAnswers(() => reply(200, joinedGlobex(false)));
    // The list cannot be read at first, so the page cannot tell and offers the join.
    let reads = 0;
    server.use(
      contractHandler("listMyOrganizations", () =>
        reads++ === 0 ? unavailable("database_unavailable") : reply(200, { items: [organization(), otherOrganization({ role: "trader" })], nextCursor: null, identityPending: false }),
      ),
    );
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    await typing().click(await joinButton());

    expect(await screen.findByText("You are already a member of Globex (Trader); nothing changed.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    await typing().click(screen.getAllByRole("button", { name: "Switch to Globex" })[0]!);
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex(READY));
  });

  it.each([
    ["share_link_not_found", 404, "The link ended in the meantime. Ask the person who sent it for a new one."],
    ["tenant_suspended", 403, "The link works again once the platform operator reactivates the organization."],
    ["share_link_not_permitted", 403, "Ask the person who sent it for a link to your address."],
    ["share_links_not_enabled", 403, "Ask an admin of the organization for an invite code instead."],
  ])("explains a join refused with %s and keeps the button", async (code, status, advice) => {
    shows(["join"], { organization: GLOBEX });
    joinAnswers(() => reply(status, problem(status, "No", { code, detail: "The service's own words" })));
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    await typing().click(await joinButton());
    expect(await screen.findByText(advice)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("You could not join");
    expect(screen.getByRole("alert")).toHaveTextContent("The service's own words");
    await waitFor(async () => expect(await joinButton()).toHaveFocus());
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("can send a join again that got no answer", async () => {
    shows(["join"], { organization: GLOBEX });
    const bodies = joinAnswers(
      () => unavailable("market_service_unavailable", 5),
      () => reply(200, joinedGlobex(true)),
    );
    renderApp({ user: traderOidc(), path: LINK, router });
    await typing().click(await joinButton());
    expect(await screen.findByText("Try again in about 5 seconds.")).toBeInTheDocument();
    await typing().click(await joinButton());
    await heading("Profile");
    expect(bodies).toHaveLength(2);
  });

  it("offers a member the switch instead of a join, and not before the memberships are read", async () => {
    let release!: () => void;
    const listed = new Promise<void>((resolve) => (release = resolve));
    shows(["join"], { organization: GLOBEX });
    server.use(
      contractHandler("listMyOrganizations", async () => {
        await listed;
        return reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: false });
      }),
    );
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("Looking up your organizations...")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Join/ })).not.toBeInTheDocument();

    release();
    await typing().click(await screen.findByRole("button", { name: "Switch to Globex" }));
    expect(screen.queryByRole("button", { name: /^Join/ })).not.toBeInTheDocument();
    // Back to the link, not to the market: the page then says what the new session may do.
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex("/share"));
    expect(restingToken()).toBe(SHARE_TOKEN);
  });

  it("finds the membership behind a members' link by asking tenants, not by the organization's name", async () => {
    refuses(["switch_organization"], "Globex");
    // Another organization of the same name.
    memberOf(organization({ name: "Globex" }), otherOrganization());
    const asked = joinAnswers(() => reply(200, joinedGlobex(false)));
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    expect(await heading("This market is in Globex")).toBeInTheDocument();
    expect(asked).toEqual([{ token: SHARE_TOKEN }]);
    await typing().click(screen.getByRole("button", { name: "Switch to Globex" }));
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex("/share"));
  });

  it("holds the switch while the identity provider lacks a membership", async () => {
    shows(["join"], { organization: GLOBEX });
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: true })));
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByRole("button", { name: "Switch to Globex" })).toBeDisabled();
    expect(screen.getByText(/Your newest organization is still being set up/)).toBeInTheDocument();
  });

  it("offers a member of a suspended organization the switch, since members still read there", async () => {
    shows([], { organization: GLOBEX });
    memberOf(organization(), otherOrganization({ status: "suspended" }));
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByRole("button", { name: "Switch to Globex" })).toBeEnabled();
  });

  it("does not take a member of a suspended organization for a stranger while the memberships cannot be read", async () => {
    let broken = true;
    shows([], { organization: GLOBEX });
    server.use(
      contractHandler("listMyOrganizations", () =>
        broken ? unavailable("database_unavailable") : reply(200, { items: [organization(), otherOrganization({ status: "suspended" })], nextCursor: null, identityPending: false }),
      ),
    );
    renderApp({ user: traderOidc(), path: LINK, router });
    expect(await screen.findByText("Your organizations could not be loaded")).toBeInTheDocument();
    expect(screen.queryByText(/takes no new members/)).not.toBeInTheDocument();

    broken = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Switch to Globex" })).toBeInTheDocument();
  });

  it("tells a platform admin, who joins no organization, to use another account", async () => {
    shows(["join"], { organization: GLOBEX });
    renderApp({ user: platformAdminOidc(), path: LINK, router });
    expect(await screen.findByText(/^Platform admins run the platform and do not join organizations\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Join/ })).not.toBeInTheDocument();

    cleanup();
    refuses(["switch_organization"], "Globex");
    joinAnswers(() => reply(403, problem(403, "Forbidden", { code: "share_link_members_only" })));
    renderApp({ user: platformAdminOidc(), path: LINK, router });
    expect(await heading("This link is for members only")).toBeInTheDocument();
    expect(screen.getByText(/^Platform admins run the platform/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "join with it" })).not.toBeInTheDocument();
  });

  it("keeps the link through the switcher in the header too", async () => {
    refuses([]);
    memberOf(organization(), otherOrganization());
    const oidc = renderApp({ user: traderOidc(), path: LINK, router });
    await heading("This link is not for your account");
    await typing().selectOptions(await screen.findByRole("combobox", { name: "Organization" }), "Globex · Tenant admin");
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex("/share"));
    expect(restingToken()).toBe(SHARE_TOKEN);
  });
});

describe("the page after a join", () => {
  it("opens the market and says whose credits count", async () => {
    memberOf(organization(), otherOrganization({ role: "trader" }));
    renderApp({ user: strangerOidc(), path: READY, router });
    expect(await heading("You are in Globex")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the market" })).toHaveAttribute("href", `/markets/${MARKET_ID}`);
    expect(screen.getByText(/You trade with the credits you have in Globex/)).toBeInTheDocument();
    expect(document.title).toBe("Shared market - Chance");
  });

  it.each([
    ["another organization", traderOidc()],
    ["none", newcomerOidc()],
  ])("offers no market when the session is in %s", async (_where, user) => {
    renderApp({ user, path: READY, router });
    expect(await heading("The shared market is in another organization")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the market" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "your profile" })).toHaveAttribute("href", "/profile");
  });

  it("leads to the list of markets when the address names no market", async () => {
    renderApp({ user: strangerOidc(), path: `/share/ready?organization=${OTHER_TENANT_ID}&market=../x`, router });
    expect(await screen.findByRole("link", { name: "Go to the markets" })).toHaveAttribute("href", "/markets");
  });

  it("gives way to the list of markets when the header switches to another organization", async () => {
    memberOf(organization(), otherOrganization());
    const oidc = renderApp({ user: traderOidc(), path: `/share/ready?organization=${TENANT_ID}&market=${MARKET_ID}`, router });
    await typing().selectOptions(await screen.findByRole("combobox", { name: "Organization" }), "Globex · Tenant admin");
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(intoGlobex("/markets"));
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
      oidc.user = Object.assign(user, { state: { returnTo, switchTo: { alias: TENANT_ID, name: "Acme Traders" } } });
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

  it("survives the way to the content, whose anchor is no share link", async () => {
    const seen = shows(["trade"]);
    let navigate!: NavigateFunction;
    renderApp({ user: traderOidc(), path: LINK, router, onNavigate: (to) => (navigate = to) });
    await heading(market().question);

    const anchor = screen.getByRole("link", { name: "Skip to the content" }).getAttribute("href");
    await act(() => navigate(`/share${anchor}`));
    await settled();

    expect(address()).toBe("/share#main");
    expect(await heading(market().question)).toBeInTheDocument();
    expect(restingToken()).toBe(SHARE_TOKEN);
    expect(seen).toHaveLength(1);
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
