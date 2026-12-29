import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NavigateFunction } from "react-router";
import type { MyOrganization } from "../src/api/tenants";
import { forgetPickerAsked, pickerAskedFor, rememberPickerAsked } from "../src/auth/organization-picker";
import { tabOrganization } from "../src/auth/tab-organization";
import { ORGANIZATIONS_PENDING_LIMIT_MS, ORGANIZATIONS_PENDING_WAIT_MS, ORGANIZATIONS_SOON_WAIT_MS, ORGANIZATIONS_SOON_WAITS } from "../src/organizations/OrganizationsContext";
import { useFakeClock } from "./support/clock";
import { contractHandler, reply, unavailable } from "./support/contract";
import { createFakeOidc, oidcUser, renewTo } from "./support/fake-oidc";
import {
  INVITE_CODE,
  market,
  MARKET_ID,
  me,
  OTHER_TENANT_ID,
  newcomerOidc,
  organization,
  otherOrganization,
  platformAdminOidc,
  quietHandlers,
  tenant,
  traderOidc,
  USER_ID,
} from "./support/fixtures";
import { heldRouter, renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
/** Long enough for a sign-in that must not start to start. */
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const THIRD_TENANT_ID = "9c8b7a6d-5e4f-4a3b-9c2d-1e0f2a3b4c5d";

/** The sign-in for Globex that comes back to returnTo; the name goes along for the case the switch is refused. */
const switchToGlobex = (returnTo: string) => ({
  state: { returnTo, switchTo: { alias: OTHER_TENANT_ID, name: "Globex" } },
  scope: `openid profile email chance-organization:${OTHER_TENANT_ID}`,
});

const intoGlobex = switchToGlobex("/profile");

beforeEach(() => server.use(...quietHandlers()));

/** The memberships as one page, or as the pages given, each read once and the last one again. */
function memberships(...pages: MyOrganization[][]) {
  const cursors: (string | null)[] = [];
  server.use(
    contractHandler("listMyOrganizations", ({ query }) => {
      const cursor = query.get("cursor");
      cursors.push(cursor);
      const index = cursor === null ? 0 : Number(cursor.slice(2));
      const last = index >= pages.length - 1;
      return reply(200, { items: pages[index] ?? [], nextCursor: last ? null : `p-${index + 1}`, identityPending: false });
    }),
  );
  return cursors;
}

// The public frame has its own header while the session is read, so never keep the first one found.
const header = () => within(screen.getByRole("banner"));
const inHeader = <T,>(find: (header: ReturnType<typeof within>) => T) => waitFor(() => find(header()));
const switcher = () => inHeader((h) => h.getByRole("combobox", { name: "Organization" }));

describe("the organization in the header", () => {
  it("names the session's organization when it is the only one", async () => {
    memberships([organization()]);
    renderApp({ user: traderOidc(), path: "/wallet" });
    expect(await inHeader((h) => h.getByText("Acme Traders"))).toBeInTheDocument();
    expect(header().queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("offers every membership with its role, reading every page", async () => {
    const cursors = memberships([organization()], [otherOrganization({ status: "suspended" })]);
    renderApp({ user: traderOidc(), path: "/wallet" });

    const select = await switcher();
    const options = within(select).getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Acme Traders · Trader", "Globex · Tenant admin (suspended)"]);
    expect(select).toHaveValue(organization().alias);
    expect(cursors).toEqual([null, "p-1"]);
  });

  it("lets the user pick a suspended organization, where its members still read and withdraw", async () => {
    memberships([organization(), otherOrganization({ status: "suspended" })]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet" });

    const select = await switcher();
    expect(within(select).getByRole("option", { name: "Globex · Tenant admin (suspended)" })).toBeEnabled();
    await typing().selectOptions(select, "Globex · Tenant admin (suspended)");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(switchToGlobex("/wallet"));
  });

  it.each([
    ["a market's page", `/markets/${MARKET_ID}`, "/markets"],
    ["the page after a deposit", "/deposits/success?session_id=cs_test_1", "/wallet"],
    ["the page after a cancelled deposit", "/deposits/cancelled", "/wallet"],
  ])("comes back from %s to its list, which the other organization has too", async (_page, path, returnTo) => {
    memberships([organization(), otherOrganization()]);
    // No deposit is remembered, so the return pages read none.
    server.use(contractHandler("getMarket", () => reply(200, market())));
    const oidc = renderApp({ user: traderOidc(), path });

    await typing().selectOptions(await switcher(), "Globex · Tenant admin");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(switchToGlobex(returnTo));
  });

  it("switches by signing in for the chosen organization and coming back to the same page", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet?tab=withdraw" });

    await typing().selectOptions(await switcher(), "Globex · Tenant admin");

    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(switchToGlobex("/wallet?tab=withdraw"));
  });

  it("waits for the button when an arrow key has changed the choice, and takes it back with the choice", async () => {
    const third = organization({ alias: "0193f1c2-7a4e-7c3b-9d51-2f6a8b0c4e99", tenantId: "0193f1c2-7a4e-7c3b-9d51-2f6a8b0c4e99", name: "Initech" });
    memberships([organization(), otherOrganization(), third]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet" });
    const select = await switcher();
    // jsdom leaves the choice to the browser, so the key and the change it makes are sent by hand.
    const arrow = (value: string) => {
      fireEvent.keyDown(select, { key: "ArrowDown" });
      fireEvent.change(select, { target: { value } });
    };

    arrow(otherOrganization().alias);
    expect(header().getByRole("button", { name: "Switch" })).toBeInTheDocument();
    arrow(third.alias);
    expect(select).toHaveValue(third.alias);
    arrow(organization().alias);
    expect(header().queryByRole("button", { name: "Switch" })).not.toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    arrow(otherOrganization().alias);
    await typing().click(header().getByRole("button", { name: "Switch" }));
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(switchToGlobex("/wallet"));
  });

  it("asks the identity provider once more when the token names none of several memberships", async () => {
    memberships([organization(), otherOrganization()]);
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: newcomerOidc(), path: "/wallet?tab=withdraw", onNavigate: (to) => (navigate = to) });
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledTimes(1));
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/wallet?tab=withdraw" } });

    // Once per user and tab: another page does not ask again.
    await act(() => navigate("/profile"));
    await screen.findByRole("heading", { level: 1, name: "Profile" });
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(1);
  });

  it("asks again on the next page when the sign-in for the picker could not start", async () => {
    memberships([organization(), otherOrganization()]);
    let navigate!: NavigateFunction;
    const oidc = createFakeOidc(newcomerOidc());
    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderApp({ oidc, path: "/wallet", onNavigate: (to) => (navigate = to) });
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledTimes(1));
    await settled();
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(1);
    expect(pickerAskedFor(USER_ID)).toBe(false);

    await act(() => navigate("/profile"));
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledTimes(2));
    expect(pickerAskedFor(USER_ID)).toBe(true);
  });

  it("does not ask for a single membership, which the first token already names", async () => {
    memberships([organization()]);
    const oidc = renderApp({ user: newcomerOidc(), path: "/profile" });
    await switcher();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("does not ask while the identity provider lacks a membership, whose sign-in would fail", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: true })),
    );
    const oidc = renderApp({ user: newcomerOidc(), path: "/profile" });
    expect(await switcher()).toBeDisabled();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("asks to choose when the identity provider was asked already", async () => {
    rememberPickerAsked(USER_ID);
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: newcomerOidc(), path: "/profile" });
    const select = await switcher();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    expect(select).toHaveValue("");
    expect(within(select).getByRole("option", { name: "Choose an organization" })).toBeDisabled();
  });

  it("shows nothing for a user without memberships", async () => {
    memberships([]);
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    expect(await screen.findByRole("heading", { level: 1, name: "Tenants" })).toBeInTheDocument();
    expect(header().queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps every page working when the list cannot be read", async () => {
    server.use(contractHandler("listMyOrganizations", () => unavailable("database_unavailable")));
    renderApp({ user: traderOidc(), path: "/wallet" });
    expect(await screen.findByRole("heading", { level: 1, name: "Wallet" })).toBeInTheDocument();
    expect(header().queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("waits while the identity provider lacks the newest membership, and reads again until it has it", async () => {
    useFakeClock();
    let reads = 0;
    server.use(
      contractHandler("listMyOrganizations", () => {
        reads += 1;
        return reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: reads === 1 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    const select = await switcher();
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute("title", "Your newest organization is still being set up");

    // Without a join or a new organization in this tab nothing hurries.
    await advance(ORGANIZATIONS_SOON_WAIT_MS);
    expect(reads).toBe(1);
    await advance(ORGANIZATIONS_PENDING_WAIT_MS - ORGANIZATIONS_SOON_WAIT_MS);
    await waitFor(() => expect(select).toBeEnabled());
    expect(reads).toBe(2);
  });
});

describe("a failed read while the identity provider catches up", () => {
  it("does not end the waiting", async () => {
    useFakeClock();
    let reads = 0;
    server.use(
      contractHandler("listMyOrganizations", () => {
        reads += 1;
        if (reads === 2) return unavailable("database_unavailable");
        return reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: reads === 1 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    expect(await switcher()).toBeDisabled();
    await advance(ORGANIZATIONS_PENDING_WAIT_MS);
    await waitFor(() => expect(reads).toBe(2));
    await advance(ORGANIZATIONS_PENDING_WAIT_MS);
    await waitFor(async () => expect(await switcher()).toBeEnabled());
    expect(reads).toBe(3);
  });
});

describe("a switch that cannot start because the identity provider is away", () => {
  const stalled = "The sign-in could not start.";

  it("is told under the select, which keeps the organization and can be used again", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet" });
    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const select = await switcher();
    await typing().selectOptions(select, "Globex · Tenant admin");
    expect(await inHeader((h) => h.getByRole("alert"))).toHaveTextContent(stalled);
    expect(select).toHaveValue(organization().alias);

    await typing().selectOptions(select, "Globex · Tenant admin");
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(header().queryByRole("alert")).not.toBeInTheDocument());
  });

  it("is told over the list of the profile", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/profile" });
    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await typing().click(await screen.findByRole("button", { name: "Switch to Globex" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(stalled);
  });
});

describe("a switch the identity provider refuses", () => {
  it("says so over the page it comes back to, in the old organization, and not on the next page", async () => {
    // Globex removed the user meanwhile: the list no longer has it, and the token of the switch names no organization.
    memberships([organization()]);
    const oidc = createFakeOidc(traderOidc());
    const answer = oidcUser({ sub: USER_ID, state: switchToGlobex("/wallet").state });
    oidc.signinCallback.mockImplementation(() => {
      oidc.user = answer;
      return Promise.resolve(answer);
    });
    let navigate!: NavigateFunction;
    renderApp({ oidc, path: "/auth/callback?code=abc&state=switch", onNavigate: (to) => (navigate = to) });

    expect(await screen.findByRole("heading", { level: 1, name: "Wallet" })).toBeInTheDocument();
    expect(screen.getByText("Could not switch to Globex: you are not a member of it any more.")).toHaveAttribute("role", "status");
    expect(await inHeader((h) => h.getByText("Acme Traders"))).toBeInTheDocument();

    await act(() => navigate("/profile"));
    await screen.findByRole("heading", { level: 1, name: "Profile" });
    expect(screen.queryByText(/Could not switch/)).not.toBeInTheDocument();
  });
});

describe("a tab left behind by another one that switched", () => {
  /** What Keycloak renews this tab's token to: Acme without the role, and Globex, where the other tab is. */
  const mixed = () => oidcUser({ sub: USER_ID, organization: { [OTHER_TENANT_ID]: { groups: ["/tenant-admin"] }, [organization().alias]: {} } });

  it("says so instead of the page, and goes back by name to the same page when asked", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet?tab=withdraw" });
    await switcher();
    // Noted a moment after the select is there.
    await waitFor(() => expect(tabOrganization()?.name).toBe("Acme Traders"));

    renewTo(oidc, mixed());
    await act(() => Promise.resolve(oidc.emit.expiring()));

    expect(await screen.findByRole("heading", { level: 1, name: "Another tab has moved on" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This tab was in Acme Traders");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    await settled();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    oidc.signinRedirect.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await typing().click(screen.getByRole("button", { name: "Go back to Acme Traders" }));
    expect(await screen.findByText("The sign-in could not start.")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Go back to Acme Traders" }));
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({
      state: { returnTo: "/wallet?tab=withdraw", switchTo: { alias: organization().alias, name: "Acme Traders" } },
      scope: `openid profile email chance-organization:${organization().alias}`,
    });
  });

  it("offers the choice of an organization to who cannot go back", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet" });
    await switcher();
    renewTo(oidc, mixed());
    await act(() => Promise.resolve(oidc.emit.expiring()));

    await typing().click(await screen.findByRole("button", { name: "Choose an organization" }));
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/" } });
  });
});

describe("remembering that the identity provider was asked for the organization", () => {
  it("keeps it for one user of the tab until it is forgotten", () => {
    expect(pickerAskedFor(USER_ID)).toBe(false);
    rememberPickerAsked(USER_ID);
    expect(pickerAskedFor(USER_ID)).toBe(true);
    expect(pickerAskedFor("someone-else")).toBe(false);
    forgetPickerAsked();
    expect(pickerAskedFor(USER_ID)).toBe(false);
  });

  it("forgets it once a token names an organization, so the next sign-in without one asks again", async () => {
    rememberPickerAsked(USER_ID);
    memberships([organization(), otherOrganization()]);
    renderApp({ user: traderOidc(), path: "/wallet" });
    await switcher();
    await waitFor(() => expect(pickerAskedFor(USER_ID)).toBe(false));
  });

  it("never asks when the tab's storage cannot be used, or every page load would ask again", () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure", "SecurityError");
    };
    const spies = [vi.spyOn(Storage.prototype, "getItem"), vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(Storage.prototype, "removeItem")];
    spies.forEach((spy) => spy.mockImplementation(refuse));
    try {
      expect(() => rememberPickerAsked(USER_ID)).not.toThrow();
      expect(() => forgetPickerAsked()).not.toThrow();
      expect(pickerAskedFor(USER_ID)).toBe(true);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});

describe("a new membership reaches the list at once", () => {
  it("after joining with an invite code", async () => {
    let joined = false;
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: joined ? [organization(), otherOrganization({ role: "trader" })] : [organization()], nextCursor: null, identityPending: false }),
      ),
      contractHandler("acceptInviteCode", () => {
        joined = true;
        return reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" });
      }),
    );
    renderApp({ user: traderOidc(), path: "/join" });
    expect(await inHeader((h) => h.getByText("Acme Traders"))).toBeInTheDocument();

    const user = typing();
    await user.type(screen.getByLabelText("Invite code"), INVITE_CODE);
    await user.click(screen.getByRole("button", { name: "Join" }));

    const select = await switcher();
    expect(within(select).getByRole("option", { name: "Globex · Trader" })).toBeInTheDocument();
  });

  it("after creating an organization", async () => {
    let created = false;
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: created ? [organization(), otherOrganization()] : [organization()], nextCursor: null, identityPending: false }),
      ),
      contractHandler("createTenant", () => {
        created = true;
        return reply(201, {
          tenant: tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex" }),
          membership: { tenantId: OTHER_TENANT_ID, userId: USER_ID, role: "tenant-admin", joinedAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z" },
        });
      }),
    );
    renderApp({ user: traderOidc(), path: "/organizations/new" });

    await create();

    const select = await switcher();
    expect(within(select).getByRole("option", { name: "Globex · Tenant admin" })).toBeInTheDocument();
  });
});

describe("the memberships on the profile", () => {
  const table = () => screen.findByRole("table", { name: "Your organizations" });
  /** Each row as its cells' text, the organization first. */
  const rows = async () =>
    within(await table())
      .getAllByRole("row")
      .slice(1)
      .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));

  it("names the session's organization and lists the single membership as current", async () => {
    memberships([organization()]);
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await rows()).toEqual([["Acme Traders acme-traders", "Trader", "Active", expect.any(String), "Current"]]);
    const details = screen.getByText("Organization", { selector: "dt" }).nextElementSibling;
    expect(details).toHaveTextContent(`Acme Traders acme-traders ${organization().tenantId}`);
  });

  it("gives every organization its own role, marks a suspended one and offers a switch to every other", async () => {
    const initech = organization({ alias: THIRD_TENANT_ID, tenantId: THIRD_TENANT_ID, name: "Initech", slug: "initech" });
    memberships([organization(), otherOrganization({ status: "suspended" }), initech]);
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await rows()).toEqual([
      ["Acme Traders acme-traders", "Trader", "Active", expect.any(String), "Current"],
      ["Globex globex", "Tenant admin", "Suspended", expect.any(String), "Switch"],
      ["Initech initech", "Trader", "Active", expect.any(String), "Switch"],
    ]);
    expect(screen.queryByRole("button", { name: "Switch to Acme Traders" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to Globex" })).toBeEnabled();
  });

  it("switches by signing in for the organization and coming back to the profile", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/profile" });

    await typing().click(await screen.findByRole("button", { name: "Switch to Globex" }));

    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("names the organization from the list when the token has none but the database has one", async () => {
    memberships([organization(), otherOrganization()]);
    server.use(contractHandler("getMe", () => reply(200, me({ tokenTenantId: null }))));
    renderApp({ user: newcomerOidc(), path: "/profile" });

    await table();
    expect(screen.getByText("Organization", { selector: "dt" }).nextElementSibling).toHaveTextContent(`Acme Traders acme-traders ${organization().tenantId}`);
  });

  it("lets a session without an organization pick one of the memberships", async () => {
    memberships([organization(), otherOrganization()]);
    server.use(contractHandler("getMe", () => reply(200, me({ tenantId: null, role: null, tokenTenantId: null }))));
    renderApp({ user: newcomerOidc(), path: "/profile" });

    expect(await screen.findByRole("button", { name: "Switch to Acme Traders" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Switch to Globex" })).toBeEnabled();
    expect(screen.getByText("Organization", { selector: "dt" }).nextElementSibling).toHaveTextContent("None in this session.");
  });

  it("lets a session without an organization switch into a suspended one, which members can still read", async () => {
    memberships([otherOrganization({ status: "suspended" })]);
    server.use(contractHandler("getMe", () => reply(200, me({ tenantId: null, role: null, tokenTenantId: null }))));
    const oidc = renderApp({ user: newcomerOidc(), path: "/profile" });

    const button = await screen.findByRole("button", { name: "Switch to Globex" });
    expect(screen.getByText("Organization", { selector: "dt" }).nextElementSibling).toHaveTextContent(
      "None in this session. Switch to one of your organizations below.",
    );
    await typing().click(button);
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("holds the switches while the identity provider lacks a membership", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization(), otherOrganization()], nextCursor: null, identityPending: true })),
    );
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await screen.findByRole("button", { name: "Switch to Globex" })).toBeDisabled();
    expect(screen.getByText(/newest organization is still being set up/)).toBeInTheDocument();
  });

  it("says so when the list cannot be read, and reads it again on request", async () => {
    let reads = 0;
    server.use(
      contractHandler("listMyOrganizations", () => {
        reads += 1;
        return reads === 1 ? unavailable("database_unavailable") : reply(200, { items: [organization()], nextCursor: null, identityPending: false });
      }),
    );
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await screen.findByText("Your organizations could not be loaded")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await table()).toBeInTheDocument();
  });

  it("offers nothing more when the session is already in the organization just joined", async () => {
    server.use(contractHandler("acceptInviteCode", () => reply(200, { tenantId: organization().tenantId, role: "trader" })));
    memberships([organization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/join" });
    await inHeader((h) => h.getByText("Acme Traders"));

    await join();

    expect(await screen.findByText("You are already a member of Acme Traders (Trader); nothing changed.")).toBeInTheDocument();
    expect(await table()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Switch to/ })).not.toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });
});

/** Types the code and joins as soon as the page lets: it waits for the memberships first. */
async function join() {
  const user = typing();
  await user.type(await screen.findByLabelText("Invite code"), INVITE_CODE);
  const button = screen.getByRole("button", { name: "Join" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
}

async function create() {
  const user = typing();
  await user.type(await screen.findByLabelText("Name"), "Globex");
  await user.click(screen.getByRole("button", { name: "Create organization" }));
}

/** The joined state the join page hands to the profile, for an entry opened directly. */
const joinedGlobex = { joined: { tenantId: OTHER_TENANT_ID, role: "trader", already: false } };

/**
 * The memberships before the join, and Globex from the accept (or its creation) on; the identity provider lacks Globex
 * for the first `pending` reads after the join. Returns how often the list was read since the join.
 */
function joining({ before = [organization()], pending = 0 }: { before?: MyOrganization[]; pending?: number } = {}) {
  let joined = false;
  let reads = 0;
  server.use(
    contractHandler("listMyOrganizations", () => {
      if (joined) reads += 1;
      const items = joined ? [...before, otherOrganization({ role: "trader" })] : before;
      return reply(200, { items, nextCursor: null, identityPending: joined && reads <= pending });
    }),
    contractHandler("acceptInviteCode", () => {
      joined = true;
      return reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" });
    }),
    contractHandler("createTenant", () => {
      joined = true;
      return reply(201, {
        tenant: tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex" }),
        membership: { tenantId: OTHER_TENANT_ID, userId: USER_ID, role: "tenant-admin", joinedAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z" },
      });
    }),
  );
  return () => reads;
}

describe("moving the session into the organization just joined or created", () => {
  it("signs a trader in for the organization just joined and comes back to the profile", async () => {
    joining();
    const oidc = renderApp({ user: traderOidc(), path: "/join" });

    await join();

    expect(await screen.findByText("You joined Globex as Trader.")).toBeInTheDocument();
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("signs in only once when StrictMode runs the effects of a profile that can move at once", async () => {
    // The list already has Globex when the profile opens (it was read again while the accept was under way), so the
    // move starts in the effects of the first render, which StrictMode runs twice.
    memberships([organization(), otherOrganization({ role: "trader" })]);
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: traderOidc(), path: "/wallet", strict: true, onNavigate: (to) => (navigate = to) });
    await switcher();

    await act(() => navigate("/profile", { state: joinedGlobex }));

    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    await settled();
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("does not move into a suspended organization by itself, but offers the switch", async () => {
    memberships([organization(), otherOrganization({ role: "trader", status: "suspended" })]);
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: traderOidc(), path: "/wallet", onNavigate: (to) => (navigate = to) });
    await switcher();

    await act(() => navigate("/profile", { state: joinedGlobex }));

    expect(await screen.findByText("You joined Globex as Trader.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("does not move again when the profile comes back from the history", async () => {
    joining();
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: traderOidc(), path: "/join", onNavigate: (to) => (navigate = to) });
    await join();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());

    // The user switched back to Acme since, and returns to the profile with Back.
    await act(() => navigate("/wallet"));
    await screen.findByRole("heading", { level: 1, name: "Wallet" });
    await act(() => navigate(-1));

    expect(await screen.findByText("You joined Globex as Trader.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
  });

  it("offers the switch when the page comes back from the back-forward cache in the middle of a move", async () => {
    joining();
    const oidc = renderApp({ user: traderOidc(), path: "/join" });
    await join();
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();

    act(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

    expect(await screen.findAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2);
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
  });

  it("signs a newcomer in for the first organization", async () => {
    joining({ before: [] });
    server.use(contractHandler("getMe", () => reply(200, me({ tenantId: null, role: null, tokenTenantId: null }))));
    const oidc = renderApp({ user: newcomerOidc(), path: "/join" });

    await join();

    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("starts only the move, not the organization picker, when the join makes a second membership", async () => {
    // The token names neither organization and the user now has two: the picker would ask in the render the move starts in.
    joining({ before: [organization()] });
    server.use(contractHandler("getMe", () => reply(200, me({ tokenTenantId: null }))));
    const oidc = renderApp({ user: newcomerOidc(), path: "/join" });

    await join();

    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    await settled();
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
    // Asked for nothing, so a later page with the two memberships still may.
    expect(pickerAskedFor(USER_ID)).toBe(false);
  });

  it.each([
    ["join", "/join", "Join an organization", join],
    ["new organization", "/organizations/new", "New organization", create],
  ])("holds the picker when the list after a %s is read before the profile is on the page", async (_page, path, heading, submit) => {
    joining({ before: [organization()] });
    server.use(contractHandler("getMe", () => reply(200, me({ tokenTenantId: null }))));
    const { router, release } = heldRouter();
    const oidc = renderApp({ user: newcomerOidc(), path, router });

    await submit();
    await inHeader((h) => h.getByRole("option", { name: /^Globex/ }));
    await settled();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(heading);
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    expect(pickerAskedFor(USER_ID)).toBe(false);

    act(release);
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    await settled();
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("leaves the picker to the next page while the profile only offers the switch", async () => {
    let joined = false;
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: joined ? [organization(), otherOrganization({ role: "trader", status: "suspended" })] : [organization()], nextCursor: null, identityPending: false }),
      ),
      contractHandler("acceptInviteCode", () => {
        joined = true;
        return reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" });
      }),
      contractHandler("getMe", () => reply(200, me({ tokenTenantId: null }))),
    );
    let navigate!: NavigateFunction;
    const oidc = renderApp({ user: newcomerOidc(), path: "/join", onNavigate: (to) => (navigate = to) });

    await join();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    await act(() => navigate("/wallet"));
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/wallet" } });
  });

  it("waits while the identity provider lacks the membership, then moves within about a second", async () => {
    useFakeClock();
    joining({ pending: 1 });
    const oidc = renderApp({ user: traderOidc(), path: "/join" });

    await join();

    expect(await screen.findByText(/Globex is still being set up at the identity provider/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to Globex" })).toBeDisabled();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    await advance(ORGANIZATIONS_SOON_WAIT_MS);
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("only offers the switch when the invite was for an organization the user is in already", async () => {
    memberships([organization(), otherOrganization({ role: "trader" })]);
    server.use(contractHandler("acceptInviteCode", () => reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" })));
    const oidc = renderApp({ user: traderOidc(), path: "/join" });
    await switcher();

    await join();

    expect(await screen.findByText("You are already a member of Globex (Trader); nothing changed.")).toBeInTheDocument();
    // The offer under the message, and the row of the table.
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    await typing().click(screen.getAllByRole("button", { name: "Switch to Globex" })[0]!);
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("holds the join until the memberships are read, so a repeated join is told apart", async () => {
    let release!: () => void;
    const listed = new Promise<void>((resolve) => (release = resolve));
    server.use(
      contractHandler("listMyOrganizations", async () => {
        await listed;
        return reply(200, { items: [organization(), otherOrganization({ role: "trader" })], nextCursor: null, identityPending: false });
      }),
      contractHandler("acceptInviteCode", () => reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" })),
    );
    const oidc = renderApp({ user: traderOidc(), path: "/join" });
    await typing().type(await screen.findByLabelText("Invite code"), INVITE_CODE);
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();

    release();
    await join();

    expect(await screen.findByText("You are already a member of Globex (Trader); nothing changed.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("neither says joined nor moves when the memberships could not be read before the join", async () => {
    let accepted = false;
    server.use(
      contractHandler("listMyOrganizations", () =>
        accepted
          ? reply(200, { items: [organization(), otherOrganization({ role: "trader" })], nextCursor: null, identityPending: false })
          : unavailable("database_unavailable"),
      ),
      contractHandler("acceptInviteCode", () => {
        accepted = true;
        return reply(200, { tenantId: OTHER_TENANT_ID, role: "trader" });
      }),
    );
    const oidc = renderApp({ user: traderOidc(), path: "/join" });

    await join();

    expect(await screen.findByText("You are a member of Globex as Trader.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("falls back to the switch when the sign-in does not start", async () => {
    joining();
    const oidc = createFakeOidc(traderOidc());
    oidc.signinRedirect.mockRejectedValueOnce(new Error("The identity provider does not answer"));
    renderApp({ oidc, path: "/join" });

    await join();

    await waitFor(() => expect(screen.getAllByRole("button", { name: "Switch to Globex" })).toHaveLength(2));
    expect(screen.queryByText("Moving you into Globex...")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The sign-in could not start.");
    await typing().click(screen.getAllByRole("button", { name: "Switch to Globex" })[0]!);
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(2);
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("moves into a new organization once the identity provider has it", async () => {
    useFakeClock();
    let created = false;
    let reads = 0;
    server.use(
      contractHandler("listMyOrganizations", () => {
        if (created) reads += 1;
        const items = created ? [organization(), otherOrganization()] : [organization()];
        return reply(200, { items, nextCursor: null, identityPending: created && reads === 1 });
      }),
      contractHandler("createTenant", () => {
        created = true;
        return reply(201, {
          tenant: tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex" }),
          membership: { tenantId: OTHER_TENANT_ID, userId: USER_ID, role: "tenant-admin", joinedAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z" },
        });
      }),
    );
    const oidc = renderApp({ user: traderOidc(), path: "/organizations/new" });

    await create();

    expect(await screen.findByText("You created Globex and are its tenant admin.")).toBeInTheDocument();
    expect(await screen.findByText(/Globex is still being set up at the identity provider/)).toBeInTheDocument();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    await advance(ORGANIZATIONS_SOON_WAIT_MS);
    expect(await screen.findByText("Moving you into Globex...")).toBeInTheDocument();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith(intoGlobex);
  });

  it("reads the list again every second right after the join, then every few seconds", async () => {
    useFakeClock();
    const reads = joining({ pending: Number.POSITIVE_INFINITY });
    const oidc = renderApp({ user: traderOidc(), path: "/join" });

    await join();
    await screen.findByText(/Globex is still being set up at the identity provider/);
    expect(reads()).toBe(1);

    for (let wait = 1; wait <= ORGANIZATIONS_SOON_WAITS; wait++) {
      await advance(ORGANIZATIONS_SOON_WAIT_MS);
      expect(reads()).toBe(1 + wait);
    }
    await advance(ORGANIZATIONS_PENDING_WAIT_MS - ORGANIZATIONS_SOON_WAIT_MS);
    expect(reads()).toBe(1 + ORGANIZATIONS_SOON_WAITS);
    await advance(ORGANIZATIONS_SOON_WAIT_MS);
    expect(reads()).toBe(2 + ORGANIZATIONS_SOON_WAITS);
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("gives up after about 2 minutes of waits in all, the short ones after the join included", async () => {
    useFakeClock();
    const reads = joining({ pending: Number.POSITIVE_INFINITY });
    renderApp({ user: traderOidc(), path: "/join" });
    await join();
    await screen.findByText(/Globex is still being set up at the identity provider/);

    let waited = 0;
    for (let wait = 1; wait <= ORGANIZATIONS_SOON_WAITS; wait++, waited += ORGANIZATIONS_SOON_WAIT_MS) await advance(ORGANIZATIONS_SOON_WAIT_MS);
    for (; waited < ORGANIZATIONS_PENDING_LIMIT_MS; waited += ORGANIZATIONS_PENDING_WAIT_MS) await advance(ORGANIZATIONS_PENDING_WAIT_MS);
    const longWaits = (ORGANIZATIONS_PENDING_LIMIT_MS - ORGANIZATIONS_SOON_WAITS * ORGANIZATIONS_SOON_WAIT_MS) / ORGANIZATIONS_PENDING_WAIT_MS;
    expect(reads()).toBe(1 + ORGANIZATIONS_SOON_WAITS + longWaits);

    await advance(3 * ORGANIZATIONS_PENDING_WAIT_MS);
    expect(reads()).toBe(1 + ORGANIZATIONS_SOON_WAITS + longWaits);

    expect(screen.getByText(/which takes longer than usual/)).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Read the list again" }));
    await waitFor(() => expect(reads()).toBe(2 + ORGANIZATIONS_SOON_WAITS + longWaits));
    expect(await screen.findByText(/the list checks by itself/)).toBeInTheDocument();
  });
});
