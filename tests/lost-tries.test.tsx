import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { contractHandler, reply } from "./support/contract";
import { INVITE_CODE, MARKET_ID, TENANT_ID, USER_ID, market, member, newcomerOidc, organization, otherOrganization, quietHandlers, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

// The first try loses its answer (504) and may have gone through. The second is refused before the service looks at the
// thing itself, which must not turn "not known yet" into "was not changed".

const typing = () => userEvent.setup({ delay: null });
const lost = () => new HttpResponse(null, { status: 504 });
const gatewayLimit = () => new HttpResponse(null, { status: 429 });
const refused = (status: number, code: string) => () =>
  HttpResponse.json({ type: "about:blank", title: "Refused", status, detail: "Try again shortly", code }, { status, headers: { "Content-Type": "application/problem+json", "Retry-After": "2" } });

/** Answers in turn, the last one again and again; returns how many requests there were. */
function answers(method: "post" | "put", path: string, ...inTurn: (() => Response)[]) {
  let requests = 0;
  server.use(http[method](`*${path}`, () => (inTurn[Math.min(requests++, inTurn.length - 1)] ?? lost)()));
  return () => requests;
}

const alertText = () => screen.getByRole("alert").textContent;

beforeEach(() => server.use(...quietHandlers()));

describe("a second try that is refused at the door after a lost answer", () => {
  async function create() {
    renderApp({ user: traderOidc(), path: "/organizations/new" });
    await screen.findByText("Acme Traders");
    await typing().type(screen.getByLabelText("Name"), "Globex");
    await press();
    expect(await screen.findByText("It is not known yet whether the organization was created")).toBeInTheDocument();
  }
  const press = () => typing().click(screen.getByRole("button", { name: "Create organization" }));

  it.each([
    ["the hour's limit", refused(429, "tenant_creation_busy")],
    ["the pause", refused(503, "tenant_creation_paused")],
    ["the gateway's limit", gatewayLimit],
  ])("finds the new organization all the same: %s", async (_name, refusal) => {
    const posts = answers("post", "/v1/tenants", lost, refusal);
    // The first try commits after the first look at the memberships.
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: posts() > 1 ? [organization(), otherOrganization({ slug: "globex" })] : [organization()], nextCursor: null, identityPending: false })));
    await create();
    await press();
    expect(await screen.findByRole("heading", { level: 1, name: "Profile" })).toBeInTheDocument();
  });

  it("does not say that the organization was not created, and says how long to wait", async () => {
    const posts = answers("post", "/v1/tenants", lost, refused(429, "tenant_creation_busy"));
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization()], nextCursor: null, identityPending: false })));
    await create();
    await press();
    await waitFor(() => expect(posts()).toBe(2));
    expect(await screen.findByText(/Your organizations do not show it so far\. .* Wait about 2 seconds before that\./)).toBeInTheDocument();
    expect(alertText()).toContain("It is not known yet whether the organization was created");
  });

  it("says nothing about the user's organizations when they cannot be read either", async () => {
    const posts = answers("post", "/v1/tenants", () => HttpResponse.error());
    server.use(http.get("*/v1/me/organizations", () => (posts() > 0 ? HttpResponse.error() : HttpResponse.json({ items: [organization()], nextCursor: null, identityPending: false }))));
    await create();
    expect(alertText()).toContain("Press the button again with the same slug");
    expect(alertText()).not.toContain("do not show it");
  });

  it("keeps the choice of a role, until an answer settles it", async () => {
    const { userId } = member();
    const changes = answers("put", `/v1/tenants/${TENANT_ID}/members/${userId}/role`, lost, refused(429, "tenant_busy"), refused(429, "role_change_busy"), refused(429, "tenant_busy"));
    server.use(contractHandler("listMembers", ({ query }) => reply(200, { items: query.get("role") === "tenant-admin" ? [member({ userId: USER_ID, role: "tenant-admin" })] : [member()], nextCursor: null })));
    renderApp({ user: tenantAdminOidc(), path: "/organization/members" });
    const picker = await screen.findByLabelText(`Role for ${userId}`);
    const save = async () => {
      const before = changes();
      await typing().selectOptions(picker, "tenant-admin");
      await typing().click(screen.getByRole("button", { name: `Save the role of ${userId}` }));
      await waitFor(() => expect(changes()).toBe(before + 1));
      await screen.findByRole("alert");
    };

    await save();
    await save();
    expect(alertText()).toContain("It is not known yet whether the role was changed");
    expect(picker).toHaveValue("tenant-admin");
    // tenants has looked at the role by then: it is still the old one.
    await save();
    expect(alertText()).toContain("The role was not changed");
    expect(picker).toHaveValue("trader");
    await save();
    expect(alertText()).toContain("The role was not changed");
  });

  it("does not say that a join failed, but does for another code", async () => {
    const posts = answers("post", "/v1/invites/accept", lost, refused(503, "overloaded"));
    renderApp({ user: newcomerOidc(), path: "/join" });
    const code = await screen.findByLabelText("Invite code");
    const join = async (text: string) => {
      const before = posts();
      await typing().clear(code);
      await typing().type(code, text);
      await waitFor(() => expect(screen.getByRole("button", { name: "Join" })).toBeEnabled());
      await typing().click(screen.getByRole("button", { name: "Join" }));
      await waitFor(() => expect(posts()).toBe(before + 1));
      await screen.findByRole("alert");
    };

    await join(INVITE_CODE);
    await join(INVITE_CODE);
    expect(alertText()).toContain("It is not known yet whether you joined");
    await join(`${INVITE_CODE.slice(0, -1)}x`);
    expect(alertText()).toContain("You could not join");
  });

  it("does not say that a market was not resolved", async () => {
    const posts = answers("post", `/v1/markets/${MARKET_ID}/resolve`, lost, gatewayLimit);
    server.use(contractHandler("getMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z" }))));
    renderApp({ user: tenantAdminOidc(), path: `/markets/${MARKET_ID}` });
    const resolve = async () => {
      const before = posts();
      await typing().click(await screen.findByRole("button", { name: "Resolve as YES" }));
      await typing().click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Resolve as YES" }));
      await waitFor(() => expect(posts()).toBe(before + 1));
      await screen.findByRole("alert");
    };

    await resolve();
    await resolve();
    expect(alertText()).toContain("It is not known yet whether the market was resolved");
  });
});
