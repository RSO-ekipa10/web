import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invite } from "../src/api/tenants";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import { INVITE_CODE, member, OTHER_TENANT_ID, platformAdminOidc, quietHandlers, tenant, tenantAdminOidc, TENANT_ID, traderOidc, USER_ID } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const invite = (overrides: Partial<Invite> = {}): Invite => ({ code: INVITE_CODE, role: "tenant-admin", maxUses: 1, expiresAt: "2026-11-18T10:00:00Z", ...overrides });
const page = <T,>(items: T[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

beforeEach(() => server.use(...quietHandlers()));

describe("tenants, for a platform admin", () => {
  async function createTenant(name: string, slug: string) {
    const user = typing();
    const nameField = await screen.findByLabelText("Name");
    if (name) await user.type(nameField, name);
    if (slug) await user.type(screen.getByLabelText("Slug"), slug);
    await user.click(screen.getByRole("button", { name: "Create tenant" }));
    return user;
  }

  it("is the start page and reads the list page by page with the service's cursor", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      contractHandler("listTenants", ({ query }) => {
        cursors.push(query.get("cursor"));
        return query.get("cursor") === "c-2" ? page([tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex", status: "suspended" })]) : page([tenant()], "c-2");
      }),
    );
    renderApp({ user: platformAdminOidc() });

    const table = await screen.findByRole("table", { name: "All tenants, oldest first" });
    expect(within(table).getByRole("rowheader", { name: "Acme Traders" })).toBeInTheDocument();
    expect(within(table).getByText("Active")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Load more tenants" }));

    expect(await within(table).findByRole("rowheader", { name: "Globex" })).toBeInTheDocument();
    expect(within(table).getByText("Suspended")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more tenants" })).not.toBeInTheDocument();
    expect(cursors).toEqual([null, "c-2"]);
  });

  it("says when no tenant exists", async () => {
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    expect(await screen.findByText("No tenant exists yet.")).toBeInTheDocument();
  });

  it("creates a tenant, shows the first admin's code once and reads the list again", async () => {
    let sent: unknown;
    server.use(
      contractHandler("listTenants", () => page(sent ? [tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex" })] : [])),
      contractHandler("createTenant", ({ body }) => {
        sent = body;
        return reply(201, { tenant: tenant({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex" }), adminInvite: invite() });
      }),
    );
    renderApp({ user: platformAdminOidc() });

    const user = await createTenant("  Globex ", "globex");

    const heading = await screen.findByRole("heading", { name: "Invite for the first admin of Globex" });
    expect(heading).toHaveFocus();
    expect(sent).toEqual({ name: "Globex", slug: "globex" });
    expect(screen.getByTestId("one-time-code")).toHaveTextContent(INVITE_CODE);
    expect(screen.getByText("Tenant admin", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("1 person")).toBeInTheDocument();
    expect(await screen.findByRole("rowheader", { name: "Globex" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("Slug")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe(INVITE_CODE);

    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
  });

  it("asks for a manual copy when the browser refuses the clipboard", async () => {
    server.use(contractHandler("createTenant", () => reply(201, { tenant: tenant(), adminInvite: invite() })));
    renderApp({ user: platformAdminOidc() });
    const user = await createTenant("Acme", "acme");
    await screen.findByTestId("one-time-code");

    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    await user.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText(/copy it yourself/)).toBeInTheDocument();
  });

  it("checks the name and the slug before sending anything", async () => {
    const create = vi.fn(() => reply(201, { tenant: tenant(), adminInvite: invite() }));
    server.use(contractHandler("createTenant", create));
    renderApp({ user: platformAdminOidc() });

    await createTenant("", "Not A Slug");

    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Enter a name of 1 to 100 characters.");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Use 3 to 40 lowercase letters/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    [409, "Slug taken", { code: "slug_taken", detail: "Another tenant already uses acme." }, "Another tenant already uses acme."],
    [400, "Validation failed", { code: "validation_failed", errors: [{ field: "slug", message: "is reserved" }] }, "slug: is reserved"],
    [403, "Forbidden", { code: "forbidden" }, "Forbidden"],
  ])("shows a %i in the service's words and no code", async (status, title, extra, words) => {
    server.use(contractHandler("createTenant", () => reply(status, problem(status, title, extra))));
    renderApp({ user: platformAdminOidc() });
    await createTenant("Acme", "acme");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The tenant was not created");
    expect(alert).toHaveTextContent(words);
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
  });

  it("shows a 503 with its wait when the list does not load, and loads it on request", async () => {
    let down = true;
    server.use(contractHandler("listTenants", () => (down ? unavailable("identity_provider_unavailable", 11) : page([tenant()]))));
    renderApp({ user: platformAdminOidc() });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the tenants");
    expect(alert).toHaveTextContent("Try again in about 11 seconds.");
    down = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("rowheader", { name: "Acme Traders" })).toBeInTheDocument();
  });

  it("keeps the rows when a later page fails, and lets the user ask again", async () => {
    let reads = 0;
    server.use(contractHandler("listTenants", () => (reads++ === 0 ? page([tenant()], "c-2") : unavailable("database_unavailable", 2))));
    renderApp({ user: platformAdminOidc() });

    await typing().click(await screen.findByRole("button", { name: "Load more tenants" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load more tenants");
    expect(screen.getByRole("rowheader", { name: "Acme Traders" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more tenants" })).toBeEnabled();
  });
});

describe("invites, for a tenant admin", () => {
  const create = () => typing().click(screen.getByRole("button", { name: "Create invite" }));

  it("creates an invite for one trader for a week by default and shows the code once", async () => {
    let seen: unknown;
    server.use(
      contractHandler("createInvite", ({ params, body }) => {
        seen = { tenant: params["id"], body };
        return reply(201, invite({ role: "trader" }));
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/admin/invites" });
    await screen.findByRole("heading", { name: "Invites" });

    await create();

    expect(await screen.findByRole("heading", { name: "Invite code" })).toHaveFocus();
    expect(seen).toEqual({ tenant: TENANT_ID, body: { role: "trader", maxUses: 1, expiresInHours: 168 } });
    expect(screen.getByTestId("one-time-code")).toHaveTextContent(INVITE_CODE);
    expect(screen.getByText("Trader", { selector: "dd" })).toBeInTheDocument();

    await typing().click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
  });

  it("sends the role, the number of people and the hours chosen", async () => {
    let sent: unknown;
    server.use(
      contractHandler("createInvite", ({ body }) => {
        sent = body;
        return reply(201, invite({ maxUses: 5 }));
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/admin/invites" });
    const user = typing();
    await user.selectOptions(await screen.findByLabelText("Role"), "tenant-admin");
    await user.clear(screen.getByLabelText("Number of people"));
    await user.type(screen.getByLabelText("Number of people"), "5");
    await user.clear(screen.getByLabelText("Valid for (hours)"));
    await user.type(screen.getByLabelText("Valid for (hours)"), "24");
    await user.click(screen.getByRole("button", { name: "Create invite" }));

    expect(await screen.findByText("5 people")).toBeInTheDocument();
    expect(sent).toEqual({ role: "tenant-admin", maxUses: 5, expiresInHours: 24 });
  });

  it("checks both numbers before sending anything", async () => {
    const created = vi.fn(() => reply(201, invite()));
    server.use(contractHandler("createInvite", created));
    renderApp({ user: tenantAdminOidc(), path: "/admin/invites" });
    const user = typing();
    await user.clear(await screen.findByLabelText("Number of people"));
    await user.type(screen.getByLabelText("Number of people"), "0");
    await user.clear(screen.getByLabelText("Valid for (hours)"));
    await user.type(screen.getByLabelText("Valid for (hours)"), "721");
    await user.click(screen.getByRole("button", { name: "Create invite" }));

    expect(screen.getByText("Enter a whole number from 1 to 100.")).toBeInTheDocument();
    expect(screen.getByText("Enter a whole number of hours from 1 to 720.")).toBeInTheDocument();
    expect(created).not.toHaveBeenCalled();
  });

  it.each([
    [400, "Invalid invite"],
    [403, "Forbidden"],
    [404, "Tenant not found"],
  ])("shows a %i and how to recover from a stale session", async (status, title) => {
    server.use(contractHandler("createInvite", () => reply(status, problem(status, title, { detail: "Said by the service." }))));
    renderApp({ user: tenantAdminOidc(), path: "/admin/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No invite was created");
    expect(alert).toHaveTextContent(title);
    expect(screen.getByRole("link", { name: "profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
  });

  it("shows a 503 with its wait", async () => {
    server.use(contractHandler("createInvite", () => unavailable("identity_provider_unavailable", 4)));
    renderApp({ user: tenantAdminOidc(), path: "/admin/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 4 seconds.");
  });
});

describe("members, for a tenant admin", () => {
  async function pickRole(userId: string, role: string) {
    const user = typing();
    await user.selectOptions(await screen.findByLabelText(`Role for ${userId}`), role);
    await user.click(screen.getByRole("button", { name: `Save the role of ${userId}` }));
  }

  it("reads the members of the own tenant page by page and marks the user", async () => {
    const tenants: (string | undefined)[] = [];
    server.use(
      contractHandler("listMembers", ({ params, query }) => {
        tenants.push(params["id"]);
        return query.get("cursor") === "m-2" ? page([member({ userId: "member-2" })]) : page([member({ userId: USER_ID, role: "tenant-admin" }), member()], "m-2");
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });

    const table = await screen.findByRole("table", { name: "Members of the tenant" });
    expect(within(table).getByText("you")).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    await typing().click(screen.getByRole("button", { name: "Load more members" }));

    expect(await within(table).findByText("member-2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more members" })).not.toBeInTheDocument();
    expect(tenants).toEqual([TENANT_ID, TENANT_ID]);
  });

  it("changes a role, shows it in the row and says when the member's session follows", async () => {
    const userId = "kc|user 7";
    let sent: unknown;
    server.use(
      contractHandler("listMembers", () => page([member({ userId })])),
      contractHandler("changeMemberRole", ({ params, body }) => {
        sent = { params, body };
        return reply(200, { tenantId: TENANT_ID, userId, role: "tenant-admin", joinedAt: "2026-11-11T10:00:00Z", updatedAt: "2026-11-11T11:00:00Z" });
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });
    expect(await screen.findByRole("button", { name: `Save the role of ${userId}` })).toBeDisabled();

    await pickRole(userId, "tenant-admin");

    expect(await screen.findByText(/Saved: Tenant admin/)).toBeInTheDocument();
    expect(sent).toEqual({ params: { id: TENANT_ID, userId }, body: { role: "tenant-admin" } });
    expect(screen.getByRole("cell", { name: "Tenant admin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Save the role of ${userId}` })).toBeDisabled();
  });

  it("explains in the service's words why the last tenant admin stays, and resets the picker", async () => {
    server.use(
      contractHandler("listMembers", () => page([member({ userId: USER_ID, role: "tenant-admin" })])),
      contractHandler("changeMemberRole", () => reply(409, problem(409, "Last tenant admin", { code: "last_tenant_admin", detail: "A tenant keeps at least one tenant admin." }))),
    );
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });

    await pickRole(USER_ID, "trader");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The role was not changed");
    expect(alert).toHaveTextContent("A tenant keeps at least one tenant admin.");
    expect(screen.getByLabelText(`Role for ${USER_ID}`)).toHaveValue("tenant-admin");
  });

  it.each([
    [400, "Bad role"],
    [403, "Forbidden"],
    [404, "Member not found"],
  ])("shows a %i of a role change", async (status, title) => {
    server.use(contractHandler("listMembers", () => page([member()])), contractHandler("changeMemberRole", () => reply(status, problem(status, title))));
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });
    await pickRole("member-1", "tenant-admin");
    expect(await screen.findByRole("alert")).toHaveTextContent(title);
  });

  it("shows a 503 of a role change with its wait", async () => {
    server.use(contractHandler("listMembers", () => page([member()])), contractHandler("changeMemberRole", () => unavailable("identity_provider_unavailable", 6)));
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });
    await pickRole("member-1", "tenant-admin");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 6 seconds.");
  });

  it("says when the list fails and, after another try, that it is empty", async () => {
    let refuse = true;
    server.use(contractHandler("listMembers", () => (refuse ? reply(403, problem(403, "Forbidden")) : page([]))));
    renderApp({ user: tenantAdminOidc(), path: "/admin/members" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the members");
    refuse = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nobody belongs to the tenant yet.")).toBeInTheDocument();
  });

  it.each([
    ["a platform admin", platformAdminOidc],
    ["a trader", traderOidc],
  ])("stays closed to %s", async (_who, session) => {
    renderApp({ user: session(), path: "/admin/members" });
    expect(await screen.findByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });
});
