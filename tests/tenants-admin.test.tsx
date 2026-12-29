import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invite, OpenInvite } from "../src/api/tenants";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import {
  INVITE_CODE,
  member,
  organization,
  OTHER_TENANT_ID,
  otherOrganization,
  platformAdminOidc,
  quietHandlers,
  tenant,
  tenantAdminOidc,
  TENANT_ID,
  tenantRow,
  traderOidc,
  USER_ID,
} from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const INVITE_ID = "0193f1c6-0d2f-7b54-8e67-5a9c3d1b7f20";
const OTHER_INVITE_ID = "0193f1c6-0d2f-7b54-8e67-5a9c3d1b7f21";
const typing = () => userEvent.setup({ delay: null });
const invite = (overrides: Partial<Invite> = {}): Invite => ({ id: INVITE_ID, code: INVITE_CODE, role: "tenant-admin", maxUses: 1, expiresAt: "2026-11-18T10:00:00Z", ...overrides });
const openInvite = (overrides: Partial<OpenInvite> = {}): OpenInvite => ({
  id: INVITE_ID,
  role: "trader",
  usesLeft: 7,
  expiresAt: "2099-01-15T09:35:00Z",
  createdBy: USER_ID,
  createdAt: "2026-12-12T09:35:00Z",
  ...overrides,
});
const page = <T,>(items: T[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

beforeEach(() => server.use(...quietHandlers()));

describe("tenants, for a platform admin", () => {
  it("is the start page and reads the list page by page with the service's cursor", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      contractHandler("listTenants", ({ query }) => {
        cursors.push(query.get("cursor"));
        return query.get("cursor") === "c-2" ? page([tenantRow({ id: OTHER_TENANT_ID, name: "Globex", slug: "globex", status: "suspended", statusVersion: 1, suspendedAt: "2026-11-02T10:00:00Z", suspendedReason: "Spam" })]) : page([tenantRow()], "c-2");
      }),
    );
    renderApp({ user: platformAdminOidc() });

    const table = await screen.findByRole("table", { name: "Tenants, oldest first" });
    expect(within(table).getByRole("rowheader", { name: "Acme Traders acme-traders" })).toBeInTheDocument();
    expect(within(table).getByText("Active")).toBeInTheDocument();
    expect(within(table).getByText("3")).toBeInTheDocument();
    // The creator by the start of the id, which is whole in the title.
    expect(within(table).getByText(USER_ID.slice(0, 8))).toHaveAttribute("title", USER_ID);
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Name", "Members", "Created", "Status", "Action"]);
    await typing().click(screen.getByRole("button", { name: "Load more tenants" }));

    expect(await within(table).findByRole("rowheader", { name: /^Globex / })).toBeInTheDocument();
    expect(within(table).getByText("Suspended (Spam)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more tenants" })).not.toBeInTheDocument();
    expect(cursors).toEqual([null, "c-2"]);
  });

  it("says when no tenant is there", async () => {
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    expect(await screen.findByText("No tenant here.")).toBeInTheDocument();
  });

  it("shows only the tenants of the status picked, reading the list again", async () => {
    const statuses: (string | null)[] = [];
    server.use(
      contractHandler("listTenants", ({ query }) => {
        statuses.push(query.get("status"));
        return page(query.get("status") === "suspended" ? [tenantRow({ name: "Globex", status: "suspended", suspendedAt: "2026-11-02T10:00:00Z", suspendedReason: "Spam" })] : [tenantRow()]);
      }),
    );
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    await screen.findByRole("rowheader", { name: "Acme Traders acme-traders" });

    await typing().selectOptions(screen.getByLabelText("Show"), "Suspended");

    expect(await screen.findByRole("rowheader", { name: /^Globex / })).toBeInTheDocument();
    expect(screen.queryByRole("rowheader", { name: "Acme Traders acme-traders" })).not.toBeInTheDocument();
    expect(statuses).toEqual([null, "suspended"]);
  });

  it("suspends a tenant only with a reason, and shows it suspended", async () => {
    let sent: unknown;
    server.use(
      contractHandler("listTenants", () => page([tenantRow()])),
      contractHandler("suspendTenant", ({ params, body }) => {
        sent = { id: params["id"], body };
        return reply(200, tenant({ status: "suspended", statusVersion: 1, suspendedAt: "2026-11-02T10:00:00Z", suspendedReason: "Spam wave" }));
      }),
    );
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    const user = typing();
    await user.click(await screen.findByRole("button", { name: "Suspend Acme Traders" }));

    await user.click(screen.getByRole("button", { name: "Confirm the suspension" }));
    expect(screen.getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true");
    expect(sent).toBeUndefined();

    await user.type(screen.getByLabelText("Reason"), "  Spam wave ");
    await user.click(screen.getByRole("button", { name: "Confirm the suspension" }));

    expect(await screen.findByText("Suspended (Spam wave)")).toBeInTheDocument();
    expect(sent).toEqual({ id: TENANT_ID, body: { reason: "Spam wave" } });
    // The form and its button are gone; the focus stays in the row.
    await waitFor(() => expect(screen.getByRole("button", { name: "Reactivate Acme Traders" })).toHaveFocus());
    expect(within(screen.getByRole("table")).getByText("3")).toBeInTheDocument();
  });

  it("does not say that the status stayed when the answer was lost", async () => {
    server.use(
      contractHandler("listTenants", () => page([tenantRow({ status: "suspended", statusVersion: 1, suspendedAt: "2026-11-02T10:00:00Z", suspendedReason: "Spam" })])),
      http.post(`*/v1/tenants/${TENANT_ID}/reactivate`, () => new HttpResponse(null, { status: 504 })),
    );
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    await typing().click(await screen.findByRole("button", { name: "Reactivate Acme Traders" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("It is not known yet whether the status was changed");
  });

  it("reactivates a suspended tenant, and shows a refusal in the service's words", async () => {
    let fail = true;
    server.use(
      contractHandler("listTenants", () => page([tenantRow({ status: "suspended", statusVersion: 1, suspendedAt: "2026-11-02T10:00:00Z", suspendedReason: "Spam" })])),
      contractHandler("reactivateTenant", () => (fail ? reply(404, problem(404, "Not Found", { code: "tenant_not_found", detail: "Tenant not found" })) : reply(200, tenant({ statusVersion: 2 })))),
    );
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    const user = typing();

    await user.click(await screen.findByRole("button", { name: "Reactivate Acme Traders" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tenant not found");

    fail = false;
    await user.click(screen.getByRole("button", { name: "Reactivate Acme Traders" }));
    expect(await within(screen.getByRole("table")).findByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets the platform admin cancel a suspension before it is sent", async () => {
    server.use(contractHandler("listTenants", () => page([tenantRow()])));
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    const user = typing();
    await user.click(await screen.findByRole("button", { name: "Suspend Acme Traders" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
  });

  it("puts the focus in the reason, and back on the row's button on Cancel or Escape", async () => {
    const suspended = vi.fn(() => reply(200, tenant({ status: "suspended" })));
    server.use(contractHandler("listTenants", () => page([tenantRow()])), contractHandler("suspendTenant", suspended));
    renderApp({ user: platformAdminOidc(), path: "/platform/tenants" });
    const user = typing();
    const suspend = await screen.findByRole("button", { name: "Suspend Acme Traders" });

    await user.click(suspend);
    expect(screen.getByLabelText("Reason")).toHaveFocus();
    expect(suspend).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(suspend).toHaveFocus();

    await user.keyboard("{Enter}");
    await user.type(screen.getByLabelText("Reason"), "Spam{Escape}");
    expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
    expect(suspend).toHaveFocus();
    expect(suspended).not.toHaveBeenCalled();
  });

  it("shows a 503 with its wait when the list does not load, and loads it on request", async () => {
    let down = true;
    server.use(contractHandler("listTenants", () => (down ? unavailable("identity_provider_unavailable", 11) : page([tenantRow()]))));
    renderApp({ user: platformAdminOidc() });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the tenants");
    expect(alert).toHaveTextContent("Try again in about 11 seconds.");
    down = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("rowheader", { name: "Acme Traders acme-traders" })).toBeInTheDocument();
  });

  it("keeps the rows when a later page fails, and lets the user ask again", async () => {
    let reads = 0;
    server.use(contractHandler("listTenants", () => (reads++ === 0 ? page([tenantRow()], "c-2") : unavailable("database_unavailable", 2))));
    renderApp({ user: platformAdminOidc() });

    await typing().click(await screen.findByRole("button", { name: "Load more tenants" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load more tenants");
    expect(screen.getByRole("rowheader", { name: "Acme Traders acme-traders" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more tenants" })).toBeEnabled();
  });
});

describe("the open invites, for a tenant admin", () => {
  const table = () => screen.findByRole("table", { name: "Open invites, oldest first" });
  const rows = async () =>
    within(await table())
      .getAllByRole("row")
      .slice(1)
      .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));
  const press = (name: string) => typing().click(screen.getByRole("button", { name }));

  it("are listed page by page with their role, the places left and who made them", async () => {
    const asked: unknown[] = [];
    server.use(
      contractHandler("listInvites", ({ params, query }) => {
        asked.push([params["id"], query.get("cursor")]);
        return query.get("cursor") === "i-2" ? page([openInvite({ id: OTHER_INVITE_ID, role: "tenant-admin", usesLeft: 1, createdBy: "someone-else" })]) : page([openInvite()], "i-2");
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await table();
    await press("Load more invites");
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(await rows()).toEqual([
      ["Trader", "7", expect.stringContaining("by you"), expect.any(String), "Revoke"],
      ["Tenant admin", "1", expect.stringContaining("by another tenant admin"), expect.any(String), "Revoke"],
    ]);
    expect(asked).toEqual([
      [TENANT_ID, null],
      [TENANT_ID, "i-2"],
    ]);
  });

  it("are none, or cannot be read, in words", async () => {
    let reads = 0;
    server.use(contractHandler("listInvites", () => (++reads === 1 ? unavailable("database_unavailable") : page([]))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    expect(await screen.findByText("Could not load the open invites")).toBeInTheDocument();
    await press("Try again");
    expect(await screen.findByText("No invite is open.")).toBeInTheDocument();
  });

  it("can be revoked, each after a question", async () => {
    const revoked = vi.fn();
    server.use(
      contractHandler("listInvites", () => page([openInvite()])),
      contractHandler("revokeInvite", ({ params }) => {
        revoked(params);
        return reply(204, undefined);
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await table();

    await press("Revoke");
    expect(screen.getByRole("button", { name: "Revoke the invite" })).toHaveFocus();
    await press("Keep it");
    expect(revoked).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Revoke" })).toHaveFocus();

    await press("Revoke");
    await press("Revoke the invite");
    expect(await within(await table()).findByText("Revoked")).toBeInTheDocument();
    expect(revoked).toHaveBeenCalledExactlyOnceWith({ id: TENANT_ID, inviteId: INVITE_ID });
    expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect(document.activeElement).toHaveRole("row");
  });

  it.each([
    ["overloaded", "The invite was not revoked"],
    ["database_unavailable", "It is not known yet whether the invite was revoked"],
  ])("stay open when the revocation fails with %s, which can be tried again", async (code, said) => {
    server.use(
      contractHandler("listInvites", () => page([openInvite()])),
      contractHandler("revokeInvite", () => unavailable(code)),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await table();
    await press("Revoke");
    await press("Revoke the invite");
    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeEnabled();
  });

  it("are read again after a new one, also when its answer was lost and its code with it", async () => {
    let creations = 0;
    server.use(
      contractHandler("listInvites", () => page([openInvite(), openInvite({ id: OTHER_INVITE_ID, usesLeft: 1 })].slice(0, creations))),
      http.post(`*/v1/tenants/${TENANT_ID}/invites`, () => (++creations === 1 ? HttpResponse.json(invite(), { status: 201 }) : new HttpResponse(null, { status: 504 }))),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByText("No invite is open.");
    await press("Create invite");
    await waitFor(async () => expect(await rows()).toHaveLength(1));

    await press("Create invite");
    expect(await screen.findByText("It is not known yet whether the invite was created")).toBeInTheDocument();
    expect(screen.queryByText("No invite was created")).not.toBeInTheDocument();
    await waitFor(async () => expect(await rows()).toHaveLength(2));
  });

  it("can be revoked while the organization is suspended, since their codes work again after it", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })),
      contractHandler("listInvites", () => page([openInvite()])),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    expect(await screen.findByText("No new invites while the organization is suspended.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Revoke" })).toBeEnabled();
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
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByRole("heading", { name: "Invites" });

    await create();

    expect(await screen.findByRole("heading", { name: "Invite code" })).toHaveFocus();
    expect(seen).toEqual({ tenant: TENANT_ID, body: { role: "trader", maxUses: 1, expiresInHours: 168 } });
    expect(screen.getByTestId("one-time-code")).toHaveTextContent(INVITE_CODE);
    expect(screen.getByText("Trader", { selector: "dd" })).toBeInTheDocument();

    await typing().click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create invite" })).toHaveFocus();
  });

  it("names the organization of the session, the one the code lets people into", async () => {
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: [otherOrganization({ role: "trader" }), organization({ role: "tenant-admin" })], nextCursor: null, identityPending: false }),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });

    expect(await screen.findByText("For Acme Traders")).toBeInTheDocument();
    expect(screen.queryByText("For Globex")).not.toBeInTheDocument();
  });

  it("copies the code, and asks for a manual copy when the browser refuses the clipboard", async () => {
    server.use(contractHandler("createInvite", () => reply(201, invite({ role: "trader" }))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();
    await screen.findByTestId("one-time-code");

    await typing().click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe(INVITE_CODE);

    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    await typing().click(screen.getByRole("button", { name: "Copy the code" }));
    expect(await screen.findByText(/copy it yourself/)).toBeInTheDocument();
  });

  it("sends the role, the number of people and the hours chosen", async () => {
    let sent: unknown;
    server.use(
      contractHandler("createInvite", ({ body }) => {
        sent = body;
        return reply(201, invite({ maxUses: 5 }));
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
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
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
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
    [403, "Forbidden"],
    [404, "Tenant not found"],
  ])("shows a %i and how to recover from a stale session", async (status, title) => {
    server.use(contractHandler("createInvite", () => reply(status, problem(status, title, { detail: "Said by the service." }))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No invite was created");
    expect(alert).toHaveTextContent(title);
    expect(screen.getByRole("link", { name: "profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
  });

  it("shows a 400 in the service's words, without the advice about the session", async () => {
    server.use(contractHandler("createInvite", () => reply(400, problem(400, "Invalid invite", { detail: "Said by the service." }))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();

    expect(await screen.findByRole("alert")).toHaveTextContent("Said by the service.");
    expect(screen.queryByRole("link", { name: "profile" })).not.toBeInTheDocument();
  });

  it("explains a refusal for a suspended organization, without the advice about the session", async () => {
    server.use(contractHandler("createInvite", () => reply(403, problem(403, "Forbidden", { code: "tenant_suspended", detail: "The organization is suspended" }))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
    await screen.findByRole("heading", { name: "Invites" });
    await create();

    expect(await screen.findByRole("alert")).toHaveTextContent("The organization is suspended");
    expect(screen.getByText("Your organization is suspended: no invites until the platform operator reactivates it.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "profile" })).not.toBeInTheDocument();
  });

  it("shows a 503 with its wait", async () => {
    server.use(contractHandler("createInvite", () => unavailable("identity_provider_unavailable", 4)));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });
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
        if (query.get("role") === null) tenants.push(params["id"]);
        return query.get("cursor") === "m-2" ? page([member({ userId: "member-2" })]) : page([member({ userId: USER_ID, role: "tenant-admin" }), member()], "m-2");
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });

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
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    expect(await screen.findByRole("button", { name: `Save the role of ${userId}` })).toBeDisabled();

    await pickRole(userId, "tenant-admin");

    expect(await screen.findByText(/Saved: Tenant admin/)).toBeInTheDocument();
    expect(sent).toEqual({ params: { id: TENANT_ID, userId }, body: { role: "tenant-admin" } });
    expect(screen.getByRole("cell", { name: "Tenant admin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Save the role of ${userId}` })).toBeDisabled();
    // The button that had the focus is disabled now; the row keeps it.
    expect(screen.getByLabelText(`Role for ${userId}`)).toHaveFocus();
    // On a phone the rows are boxes; the note is part of the member's, not a box of its own.
    expect(screen.getByText(/Saved: Tenant admin/).closest("tr")).toHaveClass("row-note");
  });

  it("explains in the service's words why the last tenant admin stays, and resets the picker", async () => {
    // A race: when the page asked, there was a second admin, who has been demoted since.
    server.use(
      contractHandler("listMembers", ({ query }) =>
        page(query.get("role") === "tenant-admin" ? [member({ userId: USER_ID, role: "tenant-admin" }), member({ role: "tenant-admin" })] : [member({ userId: USER_ID, role: "tenant-admin" })]),
      ),
      contractHandler("changeMemberRole", () => reply(409, problem(409, "Last tenant admin", { code: "last_tenant_admin", detail: "A tenant keeps at least one tenant admin." }))),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });

    await pickRole(USER_ID, "trader");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The role was not changed");
    expect(alert).toHaveTextContent("A tenant keeps at least one tenant admin.");
    expect(screen.getByLabelText(`Role for ${USER_ID}`)).toHaveValue("tenant-admin");
  });

  it("does not say that a role stayed when the answer was lost, and keeps the choice to be saved again", async () => {
    const userId = member().userId;
    const saved = { tenantId: TENANT_ID, userId, role: "tenant-admin", joinedAt: "2026-11-11T10:00:00Z", updatedAt: "2026-11-11T11:00:00Z" };
    let changes = 0;
    server.use(
      contractHandler("listMembers", ({ query }) => page(query.get("role") === "tenant-admin" ? [member({ userId: USER_ID, role: "tenant-admin" })] : [member()])),
      http.put(`*/v1/tenants/${TENANT_ID}/members/${userId}/role`, () => (++changes === 1 ? new HttpResponse(null, { status: 504 }) : HttpResponse.json(saved))),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    await pickRole(userId, "tenant-admin");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("It is not known yet whether the role was changed");
    expect(alert).toHaveTextContent("Save it again to be sure.");
    expect(screen.getByLabelText(`Role for ${userId}`)).toHaveValue("tenant-admin");
    await typing().click(screen.getByRole("button", { name: `Save the role of ${userId}` }));
    expect(await screen.findByText(/Saved: Tenant admin/)).toBeInTheDocument();
  });

  it("keeps the only tenant admin's own role and says how to change it, until another member is tenant admin", async () => {
    let admins = [member({ userId: USER_ID, role: "tenant-admin" })];
    const roleQueries: (string | null)[] = [];
    server.use(
      contractHandler("listMembers", ({ query }) => {
        if (query.get("role") !== null) roleQueries.push(`${query.get("role")}:${query.get("limit")}`);
        return page(query.get("role") === "tenant-admin" ? admins : [member({ userId: USER_ID, role: "tenant-admin" }), member()]);
      }),
      contractHandler("changeMemberRole", () => {
        admins = [...admins, member({ role: "tenant-admin" })];
        return reply(200, { tenantId: TENANT_ID, userId: "member-1", role: "tenant-admin", joinedAt: "2026-11-11T10:00:00Z", updatedAt: "2026-11-11T11:00:00Z" });
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });

    const own = await screen.findByLabelText(`Role for ${USER_ID}`);
    await waitFor(() => expect(own).toBeDisabled());
    expect(own).toHaveAccessibleDescription("You are the only tenant admin. Make another member tenant admin first, then you can change your own role.");
    expect(screen.getByLabelText("Role for member-1")).toBeEnabled();

    await pickRole("member-1", "tenant-admin");

    await waitFor(() => expect(screen.getByLabelText(`Role for ${USER_ID}`)).toBeEnabled());
    expect(screen.queryByText(/You are the only tenant admin/)).not.toBeInTheDocument();
    expect(roleQueries).toEqual(["tenant-admin:2", "tenant-admin:2"]);
  });

  it.each([
    [400, "Bad role"],
    [403, "Forbidden"],
    [404, "Member not found"],
  ])("shows a %i of a role change", async (status, title) => {
    server.use(contractHandler("listMembers", () => page([member()])), contractHandler("changeMemberRole", () => reply(status, problem(status, title))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    await pickRole("member-1", "tenant-admin");
    expect(await screen.findByRole("alert")).toHaveTextContent(title);
  });

  it("shows a 503 of a role change with its wait", async () => {
    server.use(contractHandler("listMembers", () => page([member()])), contractHandler("changeMemberRole", () => unavailable("identity_provider_unavailable", 6)));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    await pickRole("member-1", "tenant-admin");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 6 seconds.");
  });

  it("says when the list fails and, after another try, that it is empty", async () => {
    let refuse = true;
    server.use(contractHandler("listMembers", () => (refuse ? reply(403, problem(403, "Forbidden")) : page([]))));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the members");
    refuse = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nobody belongs to the tenant yet.")).toBeInTheDocument();
  });

  it.each([
    ["a platform admin", platformAdminOidc],
    ["a trader", traderOidc],
  ])("stays closed to %s", async (_who, session) => {
    renderApp({ user: session(), path: "/organization/members" });
    expect(await screen.findByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });
});

describe("a suspended organization", () => {
  const organizations = (status: "active" | "suspended", tenantId = TENANT_ID) =>
    contractHandler("listMyOrganizations", () =>
      reply(200, { items: [{ alias: tenantId, tenantId, name: "Acme Traders", slug: "acme-traders", role: "tenant-admin", joinedAt: "2026-11-01T10:00:00Z", status }], nextCursor: null, identityPending: false }),
    );

  it("shows a banner on every page while the session's organization is suspended", async () => {
    server.use(organizations("suspended"));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    expect(await screen.findByText("This organization is suspended")).toBeInTheDocument();
    expect(screen.getByText("This organization is suspended").closest("p")?.textContent).toBe(
      "This organization is suspended by the platform operator. Until it is reactivated you can only read everything and withdraw your credits; deposits, buying and every other change are paused.",
    );
  });

  it.each([
    ["the session's organization is active", "active", TENANT_ID],
    ["only another organization of the user is suspended", "suspended", OTHER_TENANT_ID],
  ] as const)("shows none when %s", async (_case, status, tenantId) => {
    server.use(organizations(status, tenantId));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    expect(await screen.findByText("Nobody belongs to the tenant yet.")).toBeInTheDocument();
    expect(screen.queryByText("This organization is suspended")).not.toBeInTheDocument();
  });

  it("creates no invite while it is suspended, and says why", async () => {
    const created = vi.fn(() => reply(201, invite()));
    server.use(organizations("suspended"), contractHandler("createInvite", created));
    renderApp({ user: tenantAdminOidc(), path: "/organization/invites" });

    expect(await screen.findByText("No new invites while the organization is suspended.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create invite" })).toBeDisabled();
    await typing().type(screen.getByLabelText("Number of people"), "{Enter}");
    expect(created).not.toHaveBeenCalled();
  });

  it("changes no role while it is suspended, and says why", async () => {
    server.use(organizations("suspended"), contractHandler("listMembers", () => page([member({ userId: USER_ID, role: "tenant-admin" }), member()])));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });

    expect(await screen.findByText("No role changes while the organization is suspended.")).toBeInTheDocument();
    expect(await screen.findByLabelText("Role for member-1")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save the role of member-1" })).toBeDisabled();
  });
});
