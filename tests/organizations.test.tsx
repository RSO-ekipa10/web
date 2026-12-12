import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyOrganization } from "../src/api/tenants";
import { ORGANIZATIONS_PENDING_WAIT_MS } from "../src/organizations/OrganizationsContext";
import { useFakeClock } from "./support/clock";
import { contractHandler, reply, unavailable } from "./support/contract";
import {
  INVITE_CODE,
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
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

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

  it("switches by signing in for the chosen organization and coming back to the same page", async () => {
    memberships([organization(), otherOrganization()]);
    const oidc = renderApp({ user: traderOidc(), path: "/wallet?tab=withdraw" });

    await typing().selectOptions(await switcher(), "Globex · Tenant admin");

    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({
      state: { returnTo: "/wallet?tab=withdraw" },
      scope: `openid profile email chance-organization:${OTHER_TENANT_ID}`,
    });
  });

  it("asks to choose when the token names none of the memberships", async () => {
    memberships([organization(), otherOrganization()]);
    renderApp({ user: newcomerOidc(), path: "/profile" });
    const select = await switcher();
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

    await act(() => vi.advanceTimersByTimeAsync(ORGANIZATIONS_PENDING_WAIT_MS));
    await waitFor(() => expect(select).toBeEnabled());
    expect(reads).toBe(2);
  });
});

describe("a new membership reaches the list at once", () => {
  it("after joining with an invite code", async () => {
    let joined = false;
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: joined ? [organization(), otherOrganization({ role: "trader" })] : [organization()], nextCursor: null, identityPending: false }),
      ),
      contractHandler("acceptInvite", () => {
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

    const user = typing();
    await user.type(await screen.findByLabelText("Name"), "Globex");
    await user.click(screen.getByRole("button", { name: "Create organization" }));

    const select = await switcher();
    expect(within(select).getByRole("option", { name: "Globex · Tenant admin" })).toBeInTheDocument();
  });
});
