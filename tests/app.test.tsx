import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { evaluateAccess, landingPath } from "../src/auth/access";
import type { AccessDecision, RouteAccess } from "../src/auth/access";
import type { AuthUser } from "../src/auth/types";
import { navigationFor } from "../src/components/Layout";
import { buildRoutes } from "../src/routes/route-table";
import { createFakeOidc, oidcUser } from "./support/fake-oidc";
import { newcomerOidc, platformAdminOidc, quietHandlers, tenantAdminOidc, TENANT_ID, traderOidc } from "./support/fixtures";
import { server } from "./support/server";
import { renderApp, TEST_CONFIG } from "./support/render";

// The pages these tests open read the API on their own; these answers keep them quiet.
beforeEach(() => server.use(...quietHandlers()));

// Section by section: trading, running the organization, the platform, then the user's own account.
const ACCOUNT_MENU = ["Profile", "Join an organization", "New organization"];
const TRADING_MENU = ["Markets", "Portfolio", "Market data", "Wallet"];
const TRADER_MENU = [...TRADING_MENU, ...ACCOUNT_MENU];
const ADMIN_MENU = [...TRADING_MENU, "Members", "Invites", "Audit log", ...ACCOUNT_MENU];

async function menu(): Promise<string[]> {
  const nav = await screen.findByRole("navigation", { name: "Main" });
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
}

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const titled = (title: string) => waitFor(() => expect(document.title).toBe(`${title} - Chance`));

describe("without a session", () => {
  it("offers the sign-in, which comes back to the address that was asked for", async () => {
    const oidc = renderApp({ path: "/wallet?tab=deposit" });
    expect(screen.getByRole("status")).toHaveTextContent("Signing you in...");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Sign in" }));
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/wallet?tab=deposit" } });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    await titled("Sign in");
  });

  it("offers a new account next to the sign-in, through the identity provider's sign-up form", async () => {
    const oidc = renderApp({ path: "/wallet?tab=deposit" });
    const create = await screen.findByRole("button", { name: "Create account" });
    // A screen reader hears what comes after the form together with the button.
    expect(create).toHaveAccessibleDescription(
      "A new account gets a mail with a link to confirm its e-mail address. After that it can create an organization or join one with an invite code.",
    );

    await userEvent.setup().click(create);
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/wallet?tab=deposit" }, prompt: "create" });
  });

  it("reaches both ways in with the keyboard, the sign-in first", async () => {
    const oidc = renderApp({ path: "/profile" });
    const user = userEvent.setup();
    const signIn = await screen.findByRole("button", { name: "Sign in" });

    await user.tab();
    expect(signIn).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Create account" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/profile" }, prompt: "create" });

    await user.tab({ shift: true });
    await user.keyboard(" ");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/profile" } });
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(2);
  });

  it("says that the sign-in could not start when the identity provider does not answer, until a new try", async () => {
    const oidc = renderApp({ path: "/wallet" });
    const user = userEvent.setup();
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await user.click(signIn);
    expect(await screen.findByRole("alert")).toHaveTextContent("The sign-in could not start.");

    await user.click(signIn);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(2);
  });

  it("keeps both ways in when the session ended, under the reason", async () => {
    const oidc = renderApp({ user: traderOidc() });
    await menu();
    act(() => oidc.emit.expired());
    expect(await screen.findByRole("status")).toHaveTextContent("Your session has ended.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
  });

  it("says why when the session ended", async () => {
    const oidc = renderApp({ user: traderOidc() });
    await menu();
    act(() => oidc.emit.expired());
    expect(await screen.findByRole("status")).toHaveTextContent("Your session has ended.");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});

describe("the login", () => {
  it("ends on the page the user asked for, not on the start page", async () => {
    const back = oidcUser({ roles: ["tenant-admin"], organization: [TENANT_ID], state: { returnTo: "/audit" } });
    const oidc = createFakeOidc(back);
    oidc.signinCallback.mockResolvedValue(back);
    renderApp({ oidc, path: "/auth/callback?code=abc&state=xyz" });
    expect(await heading("Audit log")).toBeInTheDocument();
  });

  it("explains a failure and can be tried again", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error("The login was refused"));
    renderApp({ oidc, path: "/auth/callback?error=access_denied" });
    expect(await heading("Sign-in failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The login was refused");
    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in again" }));
    expect(await screen.findByText("The sign-in could not start.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in again" }));
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/" } });
    await titled("Sign-in failed");
  });

  it("has a general message for a failure without one", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error(""));
    renderApp({ oidc, path: "/auth/callback?error=x" });
    expect(await screen.findByRole("alert")).toHaveTextContent("The identity provider did not complete the login.");
  });
});

describe("the menu and the start page by role", () => {
  it.each([
    ["a trader", traderOidc, TRADER_MENU, "Markets"],
    ["a tenant admin", tenantAdminOidc, ADMIN_MENU, "Markets"],
    ["a platform admin", platformAdminOidc, ["Tenants", "Profile"], "Tenants"],
    ["a user without a tenant", newcomerOidc, ACCOUNT_MENU, "Join an organization"],
  ])("%s", async (_who, session, entries, start) => {
    renderApp({ user: session() });
    expect(await menu()).toEqual(entries);
    expect(await heading(start)).toBeInTheDocument();
  });

  it("groups the menu by what the entries are for", async () => {
    renderApp({ user: tenantAdminOidc() });
    await menu();
    const nav = screen.getByRole("navigation", { name: "Main" });
    const group = (name: string) =>
      within(within(nav).getByRole("list", { name }))
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(group("Trading")).toEqual(TRADING_MENU);
    expect(group("Organization")).toEqual(["Members", "Invites", "Audit log"]);
    expect(group("Account")).toEqual(ACCOUNT_MENU);
    expect(within(nav).queryByRole("list", { name: "Platform" })).not.toBeInTheDocument();
  });

  it("shows the user's name and roles and signs out", async () => {
    const oidc = renderApp({ user: oidcUser({ roles: ["tenant-admin", "platform-admin"], organization: [TENANT_ID] }) });
    await menu();
    expect(screen.getByText("Ana Novak")).toBeInTheDocument();
    expect(screen.getByText("Tenant admin, Platform admin")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
    expect(oidc.signoutRedirect).toHaveBeenCalledOnce();
  });

  it.each([
    ["a member without a tenant role", oidcUser({ organization: [TENANT_ID] }), "Member"],
    ["a user without a tenant", oidcUser(), "No tenant yet"],
  ])("labels %s", async (_who, session, label) => {
    renderApp({ user: session });
    await menu();
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe("moving around", () => {
  it("marks the current page, focuses it and names it in the tab", async () => {
    renderApp({ user: traderOidc() });
    await menu();
    await userEvent.setup().click(screen.getByRole("link", { name: "Wallet" }));
    expect(await heading("Wallet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Wallet" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
    await titled("Wallet");
  });

  it("leaves the focus alone on the first page", async () => {
    renderApp({ user: traderOidc(), path: "/portfolio" });
    expect(await heading("Portfolio")).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveFocus();
  });

  it("folds the menu behind a button on narrow screens", async () => {
    renderApp({ user: traderOidc() });
    // Any navigation closes the menu, the move to the start page as well.
    expect(await heading("Markets")).toBeInTheDocument();
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("navigation", { name: "Main" })).toHaveClass("nav-open");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    await user.click(screen.getByRole("link", { name: "Portfolio" }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the menu on any navigation, also from the name of the app or the balance", async () => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await menu();
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Menu" });

    await user.click(toggle);
    await user.click(await screen.findByRole("link", { name: /^Balance:/ }));
    expect(await heading("Portfolio")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    await user.click(screen.getByRole("link", { name: "Chance" }));
    expect(await heading("Markets")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the menu on Escape and puts the focus back on its button", async () => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await menu();
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Menu" });
    await user.click(toggle);
    act(() => screen.getByRole("link", { name: "Wallet" }).focus());

    await user.keyboard("{Escape}");

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("has a skip link to the page", async () => {
    renderApp({ user: traderOidc() });
    await menu();
    expect(screen.getByRole("link", { name: "Skip to the content" })).toHaveAttribute("href", "#main");
  });

  it("goes to the start page from the name of the app", async () => {
    renderApp({ user: platformAdminOidc(), path: "/profile" });
    await menu();
    await userEvent.setup().click(screen.getByRole("link", { name: "Chance" }));
    expect(await heading("Tenants")).toBeInTheDocument();
  });

  it("sends the callback address on to the start page", async () => {
    renderApp({ user: traderOidc(), path: "/auth/callback" });
    expect(await heading("Markets")).toBeInTheDocument();
  });

  it("answers an unknown address with 'page not found'", async () => {
    renderApp({ user: traderOidc(), path: "/no/such/page" });
    expect(await heading("Page not found")).toBeInTheDocument();
    await titled("Page not found");
  });
});

describe("the guard", () => {
  it("refuses a page of another role at its address", async () => {
    renderApp({ user: traderOidc(), path: "/audit" });
    expect(await heading("Not allowed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This page is not open to your role.");
    expect(screen.queryByRole("heading", { name: "Audit log" })).not.toBeInTheDocument();
    await titled("Not allowed");
  });

  it.each(["/organization/members", "/organization/invites", "/platform/tenants"])("keeps a trader out of %s", async (path) => {
    renderApp({ user: traderOidc(), path });
    expect(await heading("Not allowed")).toBeInTheDocument();
  });

  it("opens a page the role allows", async () => {
    renderApp({ user: tenantAdminOidc(), path: "/audit" });
    expect(await heading("Audit log")).toBeInTheDocument();
    await titled("Audit log");
  });

  it("says what is coming on a page that is not built yet", async () => {
    renderApp({ user: traderOidc(), path: "/market-data" });
    expect(await heading("Market data")).toBeInTheDocument();
    expect(screen.getByText("Coming soon.").closest("p")).toHaveTextContent("Coming soon. Price history and charts of the markets will be here.");
    await titled("Market data");
  });

  it("points a user without a tenant to the invite code", async () => {
    renderApp({ user: newcomerOidc(), path: "/markets" });
    expect(await screen.findByRole("alert")).toHaveTextContent("This page is for members of a tenant.");
    expect(screen.getByRole("link", { name: "Use it to join your tenant" })).toHaveAttribute("href", "/join");
  });

  it("gives a platform admin no join hint on a trading page", async () => {
    renderApp({ user: platformAdminOidc(), path: "/wallet" });
    expect(await screen.findByRole("alert")).toHaveTextContent("This page is for members of a tenant.");
    expect(screen.queryByRole("link", { name: "Use it to join your tenant" })).not.toBeInTheDocument();
  });

  it("lets a member join a further organization, but not a platform admin", async () => {
    renderApp({ user: tenantAdminOidc(), path: "/join" });
    expect(await heading("Join an organization")).toBeInTheDocument();
  });

  it("keeps a platform admin off the join page", async () => {
    renderApp({ user: platformAdminOidc(), path: "/join" });
    expect(await heading("Not allowed")).toBeInTheDocument();
  });
});

describe("the deposit return pages", () => {
  it("are at the paths of the configuration", async () => {
    renderApp({ user: traderOidc(), path: "/deposits/cancelled" });
    expect(await heading("Deposit cancelled")).toBeInTheDocument();
  });

  it("follow another configuration and stay out of the menu", async () => {
    const config = { ...TEST_CONFIG, depositSuccessPath: "/paid", depositCancelPath: "/not-paid" };
    renderApp({ user: traderOidc(), path: "/paid", config });
    expect(await heading("Deposit")).toBeInTheDocument();
    expect(await menu()).toEqual(TRADER_MENU);
  });

  it("are only for wallet users", async () => {
    renderApp({ user: platformAdminOidc(), path: "/deposits/success" });
    expect(await heading("Not allowed")).toBeInTheDocument();
  });
});

describe("the rules behind it", () => {
  const user = (fields: Partial<AuthUser>): AuthUser => ({ id: "u", username: "u", name: "U", email: null, roles: [], tenantId: null, ...fields });

  const cases: [Partial<AuthUser>, RouteAccess, AccessDecision][] = [
    [{}, {}, { allowed: true }],
    [{}, { roles: ["trader"] }, { allowed: false, reason: "role" }],
    [{ roles: ["trader"] }, { roles: ["trader", "tenant-admin"] }, { allowed: true }],
    [{ roles: ["platform-admin"] }, { notRoles: ["platform-admin"] }, { allowed: false, reason: "role" }],
    [{ roles: ["trader"] }, { notRoles: ["platform-admin"] }, { allowed: true }],
    [{}, { tenant: "required" }, { allowed: false, reason: "tenant-required" }],
    [{ tenantId: "t" }, { tenant: "required" }, { allowed: true }],
    [{ tenantId: "t" }, { tenant: "none" }, { allowed: false, reason: "tenant-present" }],
    [{}, { tenant: "none" }, { allowed: true }],
  ];

  it.each(cases)("user %j, rule %j: %j", (fields, rule, decision) => {
    expect(evaluateAccess(user(fields), rule)).toEqual(decision);
  });

  it("picks the start page by role and tenant", () => {
    expect(landingPath(user({ roles: ["platform-admin"] }))).toBe("/platform/tenants");
    expect(landingPath(user({}))).toBe("/join");
    expect(landingPath(user({ roles: ["trader"], tenantId: "t" }))).toBe("/markets");
  });

  it("has no page at an address the gateway keeps from the app", () => {
    const elsewhere = /^\/(admin|v1|realms|resources|checkout)(\/|$)/;
    expect(buildRoutes(TEST_CONFIG).filter((route) => elsewhere.test(route.path))).toEqual([]);
  });

  it("builds the menu from the same table as the guard, in order and without duplicates", () => {
    const routes = buildRoutes(TEST_CONFIG);
    expect(navigationFor(user({ roles: ["tenant-admin"], tenantId: "t" }), routes).map((item) => item.label)).toEqual(ADMIN_MENU);
    expect(navigationFor(user({}), [...routes].reverse()).map((item) => item.path)).toEqual(["/profile", "/join", "/organizations/new"]);
    expect(new Set(routes.map((route) => route.path)).size).toBe(routes.length);
  });
});
