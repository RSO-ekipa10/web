import { HttpResponse, http } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { slugFrom } from "../src/pages/CreateOrganizationPage";
import { contractHandler, problem, reply } from "./support/contract";
import { me, newcomerOidc, OTHER_TENANT_ID, platformAdminOidc, quietHandlers, tenant, traderOidc, USER_ID } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

beforeEach(() => server.use(...quietHandlers()));

const created = (name = "Globex", slug = "globex") =>
  reply(201, {
    tenant: tenant({ id: OTHER_TENANT_ID, name, slug }),
    membership: { tenantId: OTHER_TENANT_ID, userId: USER_ID, role: "tenant-admin", joinedAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-01T10:00:00Z" },
  });

async function fill(name: string, slug?: string) {
  const user = typing();
  const nameField = await screen.findByLabelText("Name");
  if (name) await user.type(nameField, name);
  if (slug !== undefined) {
    await user.clear(screen.getByLabelText("Slug"));
    if (slug) await user.type(screen.getByLabelText("Slug"), slug);
  }
  await user.click(screen.getByRole("button", { name: "Create organization" }));
}

describe("new organization", () => {
  it("proposes the slug from the name, creates the organization and opens the profile, which waits for the identity provider", async () => {
    let sent: unknown;
    server.use(
      contractHandler("createTenant", ({ body }) => {
        sent = body;
        return created();
      }),
      contractHandler("getMe", () => reply(200, me({ tenantId: OTHER_TENANT_ID, role: "tenant-admin", tokenTenantId: null, tokenNeedsRefresh: true, identityPending: true }))),
    );
    renderApp({ user: newcomerOidc(), path: "/organizations/new" });

    await fill("  Globex  ");

    expect(await screen.findByText("You created Globex and are its tenant admin.")).toBeInTheDocument();
    expect(sent).toEqual({ name: "Globex", slug: "globex" });
    expect(await screen.findByText(/being set up at the identity provider/)).toBeInTheDocument();
  });

  it("keeps a slug the user typed, also when the name changes afterwards", async () => {
    let sent: unknown;
    server.use(contractHandler("createTenant", ({ body }) => ((sent = body), created("Acme", "acme-hq"))));
    renderApp({ user: traderOidc(), path: "/organizations/new" });
    const user = typing();
    await user.type(await screen.findByLabelText("Name"), "Acme");
    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "acme-hq");
    await user.type(screen.getByLabelText("Name"), " Corp");
    await user.click(screen.getByRole("button", { name: "Create organization" }));

    await waitFor(() => expect(sent).toEqual({ name: "Acme Corp", slug: "acme-hq" }));
  });

  it("checks the name and the slug before sending anything", async () => {
    const create = vi.fn(() => created());
    server.use(contractHandler("createTenant", create));
    renderApp({ user: newcomerOidc(), path: "/organizations/new" });

    await fill("", "Not A Slug");

    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Enter a name of 1 to 100 characters.");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-invalid", "true");
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    [403, "Forbidden", { code: "email_not_verified", detail: "Verify your e-mail address before you create an organization" }, {}, /verification e-mail/],
    [409, "Conflict", { code: "tenant_limit_reached", detail: "You have created 3 organizations, the most one user may create" }, {}, /invite instead/],
    [409, "Conflict", { code: "slug_taken", detail: 'The slug "globex" is already taken' }, {}, /another slug/],
    [429, "Too Many Requests", { code: "tenant_creation_busy", detail: "Many organizations were created in the last hour" }, { "Retry-After": "1500" }, /about 25 minutes/],
    [429, "Too Many Requests", { code: "tenant_busy", detail: "This organization has too many requests in progress; try again shortly" }, { "Retry-After": "2" }, /2 seconds/],
    [503, "Service Unavailable", { code: "tenant_creation_paused", detail: "Creating organizations is paused for now" }, { "Retry-After": "300" }, /about 5 minutes/],
  ])("shows a %i (%s) in the service's words with what to do", async (status, title, extra, headers, advice) => {
    server.use(contractHandler("createTenant", () => reply(status, problem(status, title, extra), { headers })));
    renderApp({ user: newcomerOidc(), path: "/organizations/new" });

    await fill("Globex");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The organization was not created");
    expect(alert).toHaveTextContent(extra.detail);
    expect(screen.getByText(advice)).toBeInTheDocument();
    expect(screen.queryByText(/from your network/)).not.toBeInTheDocument();
  });

  it("explains the gateway's bare 429 as the limit of the network's address", async () => {
    server.use(http.post("*/v1/tenants", () => new HttpResponse(null, { status: 429 })));
    renderApp({ user: newcomerOidc(), path: "/organizations/new" });

    await fill("Globex");

    expect(await screen.findByText(/from your network/)).toBeInTheDocument();
  });

  it("is in the menu of every user except a platform admin", async () => {
    renderApp({ user: traderOidc(), path: "/profile" });
    expect(await screen.findByRole("link", { name: "New organization" })).toBeInTheDocument();
  });

  it("keeps a platform admin out", async () => {
    renderApp({ user: platformAdminOidc(), path: "/organizations/new" });
    expect(await screen.findByRole("heading", { name: /not allowed|no access/i })).toBeInTheDocument();
  });
});

describe("slugFrom", () => {
  it.each([
    ["Acme Corp", "acme-corp"],
    ["  Žabe & Co. d.o.o.  ", "zabe-co-d-o-o"],
    ["---", ""],
    ["x".repeat(50), "x".repeat(40)],
    [`${"a".repeat(39)} b`, "a".repeat(39)],
  ])("%j becomes %j", (name, slug) => {
    expect(slugFrom(name)).toBe(slug);
  });
});
