import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkTypesFor } from "../src/api/markets";
import type { CreatedShareLink, LinkType, Market, ShareLink, SharingPolicy } from "../src/api/markets";
import { readAddresses } from "../src/lib/emails";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, me, organization, quietHandlers, shareLink, SHARE_TOKEN, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const PATH = `/markets/${MARKET_ID}`;
const LINK_URL = `${location.origin}/share#${SHARE_TOKEN}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const ALL: SharingPolicy = { whoMayShare: "members", linkTypes: ["members", "profiles", "everyone"] };
const HEADING = { name: "Share this market" };

beforeEach(() => server.use(...quietHandlers()));
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(document, "execCommand");
});

const showMarket = (overrides: Partial<Market> = {}) => server.use(contractHandler("getMarket", () => reply(200, market({ sharing: ALL, ...overrides }))));

/** The links markets has; a new one goes to the front of the list, without its token. Returns the bodies it was sent. */
function linksAre(...links: ShareLink[]) {
  const stored = [...links];
  const bodies: { type: LinkType; emails?: string[]; expiresAt?: string }[] = [];
  let lists = 0;
  server.use(
    contractHandler("listShareLinks", () => {
      lists += 1;
      return reply(200, { items: stored, nextCursor: null });
    }),
    contractHandler("createShareLink", ({ body }) => {
      bodies.push(body);
      const link = shareLink({ id: `01a26b00-0000-7000-8000-00000000c0${10 + stored.length}`, type: body.type, emails: body.emails ?? [], expiresAt: body.expiresAt ?? null });
      stored.unshift(link);
      const created: CreatedShareLink = { ...link, token: SHARE_TOKEN, urlPath: `/share#${SHARE_TOKEN}` };
      return reply(201, created, { headers: { Location: `/v1/markets/${MARKET_ID}/share-links/${link.id}` } });
    }),
  );
  return { bodies, lists: () => lists };
}

const openLinks = async () => typing().click(await screen.findByRole("button", { name: "Make or see links" }));
const make = () => typing().click(screen.getByRole("button", { name: "Make a link" }));
const table = () => screen.findByRole("table", { name: "Share links of the market" });
const rows = async () => within(await table()).getAllByRole("row").slice(1);

describe("who may share", () => {
  const policy = (whoMayShare: SharingPolicy["whoMayShare"], ...linkTypes: LinkType[]) => ({ status: "open" as const, sharing: { whoMayShare, linkTypes } });

  it("follows the market's policy and its status", () => {
    expect(linkTypesFor(policy("members", "everyone", "members"), false)).toEqual(["members", "everyone"]);
    expect(linkTypesFor(policy("admins", "profiles"), false)).toEqual([]);
    expect(linkTypesFor(policy("admins", "profiles"), true)).toEqual(["profiles"]);
    expect(linkTypesFor(policy("none", "members"), true)).toEqual([]);
    for (const status of ["draft", "opening"] as const) expect(linkTypesFor({ ...policy("members", "members"), status }, true)).toEqual([]);
    for (const status of ["closed", "resolved"] as const) expect(linkTypesFor({ ...policy("members", "members"), status }, false)).toEqual(["members"]);
  });

  it.each([
    ["a policy for admins only", { sharing: { ...ALL, whoMayShare: "admins" as const } }],
    ["a policy for nobody", { sharing: { ...ALL, whoMayShare: "none" as const } }],
  ])("shows a trader nothing about sharing under %s", async (_what, overrides) => {
    showMarket(overrides);
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
    expect(screen.queryByRole("heading", HEADING)).not.toBeInTheDocument();
  });

  it("asks for the links only once they are wanted, and hides them again", async () => {
    showMarket();
    const { lists } = linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByRole("heading", HEADING)).toBeInTheDocument();
    expect(lists()).toBe(0);

    await openLinks();
    expect(await screen.findByText("No links yet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your links" })).toBeInTheDocument();
    expect(lists()).toBe(1);

    await typing().click(screen.getByRole("button", { name: "Hide the links", expanded: true }));
    expect(screen.queryByRole("button", { name: "Make a link" })).not.toBeInTheDocument();
  });
});

describe("making a link", () => {
  it("offers the types of the policy, says what each does, and leaves the choice out when there is one", async () => {
    showMarket();
    linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    const type = screen.getByRole("combobox", { name: "Who can use the link" });
    expect(within(type).getAllByRole("option").map((option) => option.textContent)).toEqual(["Members of the organization", "Chosen people", "Everyone who has the link"]);
    expect(type).toHaveAccessibleDescription(/members only/);
    await typing().selectOptions(type, "everyone");
    expect(type).toHaveAccessibleDescription(/can join the organization as a trader/);
  });

  it("names the organization of a market that only its members may open", async () => {
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization()], nextCursor: null, identityPending: false })));
    showMarket({ sharing: { whoMayShare: "members", linkTypes: ["members"] } });
    const { bodies } = linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    expect(await screen.findByText(/^Members of the organization \(Acme Traders\)/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Who can use the link" })).not.toBeInTheDocument();
    await make();
    expect(await screen.findByTestId("one-time-code")).toHaveTextContent(LINK_URL);
    expect(bodies[0]).toMatchObject({ type: "members" });
  });

  it("shows the link once, for a week unless another time is chosen, and puts it in the list without its token", async () => {
    showMarket();
    const { bodies } = linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await make();

    expect(await screen.findByTestId("one-time-code")).toHaveTextContent(LINK_URL);
    expect(screen.getByRole("heading", { name: "Share link" })).toHaveFocus();
    const lasts = Date.parse(bodies[0]!.expiresAt!) - Date.now();
    expect(lasts).toBeGreaterThan(7 * DAY_MS - 60_000);
    expect(lasts).toBeLessThanOrEqual(7 * DAY_MS);
    expect(await rows()).toHaveLength(1);

    await typing().click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByText(LINK_URL)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(SHARE_TOKEN);
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(SHARE_TOKEN);
    expect(screen.getByRole("button", { name: "Make a link" })).toHaveFocus();
  });

  it("sends no end for a link that works until it is revoked", async () => {
    showMarket();
    const { bodies } = linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await typing().selectOptions(screen.getByRole("combobox", { name: "Who can use the link" }), "everyone");
    await typing().selectOptions(screen.getByRole("combobox", { name: "How long it works" }), "Until it is revoked");
    await make();
    expect(await screen.findByText(/works until it is revoked/)).toBeInTheDocument();
    expect(bodies).toEqual([{ type: "everyone" }]);
  });

  it("checks the addresses of chosen people before it sends them", async () => {
    showMarket();
    const { bodies } = linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await typing().selectOptions(screen.getByRole("combobox", { name: "Who can use the link" }), "profiles");
    const addresses = screen.getByRole("textbox", { name: "E-mail addresses" });

    await make();
    expect(await screen.findByText("Enter at least one e-mail address.")).toBeInTheDocument();
    await typing().type(addresses, "ana@example.org, marko@");
    expect(screen.getByText("Not an e-mail address: marko@")).toBeInTheDocument();
    expect(addresses).toBeInvalid();
    await make();
    expect(bodies).toEqual([]);

    await typing().type(addresses, "example.org");
    await make();
    expect(await screen.findByTestId("one-time-code")).toBeInTheDocument();
    expect(bodies[0]).toMatchObject({ type: "profiles", emails: ["ana@example.org", "marko@example.org"] });
    expect(addresses).toHaveValue("");
    expect(within((await rows())[0]!).getByText("ana@example.org, marko@example.org")).toBeInTheDocument();
  });

  it("keeps the addresses after a refusal and shows the service's words", async () => {
    showMarket();
    const { lists } = linksAre();
    server.use(contractHandler("createShareLink", () => reply(403, problem(403, "Forbidden", { code: "forbidden", detail: "The sharing policy of this market does not let you share it" }))));
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await typing().selectOptions(screen.getByRole("combobox", { name: "Who can use the link" }), "profiles");
    await typing().type(screen.getByRole("textbox", { name: "E-mail addresses" }), "ana@example.org");
    await make();
    expect(await screen.findByText("The sharing policy of this market does not let you share it")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "E-mail addresses" })).toHaveValue("ana@example.org");
    expect(screen.queryByTestId("one-time-code")).not.toBeInTheDocument();
    // A link made by a request whose answer was lost would be in the list.
    await waitFor(() => expect(lists()).toBe(2));
  });

  it("says how to make room for one more link", async () => {
    const detail = "You already have 20 active links to this market; revoke one to make another";
    showMarket();
    linksAre();
    server.use(contractHandler("createShareLink", () => reply(409, problem(409, "Conflict", { code: "too_many_share_links", detail }))));
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await make();
    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it("says when the next link can be made after a day's worth of them", async () => {
    const detail = "You have made 50 share links in the last 24 hours; try again later";
    showMarket();
    linksAre();
    const usedUp = problem(429, "Too Many Requests", { code: "share_link_limit_reached", detail });
    server.use(contractHandler("createShareLink", () => reply(429, usedUp, { headers: { "Retry-After": "30600" } })));
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await make();
    expect(await screen.findByText(detail)).toBeInTheDocument();
    expect(screen.getByText("Try again in about 9 hours.")).toBeInTheDocument();
  });

  it("makes no link in a suspended organization but still revokes one", async () => {
    server.use(
      contractHandler("getMe", () => reply(200, me({ tenantStatus: "suspended" }))),
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ status: "suspended" })], nextCursor: null, identityPending: false })),
    );
    showMarket();
    linksAre(shareLink());
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await waitFor(() => expect(screen.getByRole("button", { name: "Make a link" })).toBeDisabled());
    expect(screen.getByText(/can still be revoked/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Revoke" })).toBeEnabled();
  });

  it("says that a link to a market that has ended only shows it", async () => {
    showMarket({ status: "closed", closedAt: "2027-03-31T12:00:00Z" });
    linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    expect(screen.getByText("Trading has ended, so a link only shows the market.")).toBeInTheDocument();
  });
});

describe("passing the link on", () => {
  async function madeLink() {
    showMarket();
    linksAre();
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await make();
    await screen.findByTestId("one-time-code");
  }

  it("copies it", async () => {
    await madeLink();
    await typing().click(screen.getByRole("button", { name: "Copy the link" }));
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe(LINK_URL);
  });

  it.each([
    ["copies the selected text", true, "Copied."],
    ["leaves it selected to copy by hand", false, "The browser did not let the page copy it. Select the link and copy it yourself."],
  ])("%s when the browser refuses its clipboard", async (_what, works, words) => {
    await madeLink();
    const user = typing();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    const command = vi.fn(() => works);
    Object.assign(document, { execCommand: command });
    await user.click(screen.getByRole("button", { name: "Copy the link" }));
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(command).toHaveBeenCalledWith("copy");
    expect(getSelection()?.toString()).toBe(LINK_URL);
  });

  it("offers the device's own list of apps only where there is one", async () => {
    await madeLink();
    expect(screen.queryByRole("button", { name: "Send the link..." })).not.toBeInTheDocument();
  });

  it("hands the link to the device, takes a closed list for no failure and says when it cannot open", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>().mockResolvedValueOnce().mockRejectedValueOnce(new DOMException("closed", "AbortError")).mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    Object.assign(navigator, { share });
    await madeLink();
    const send = screen.getByRole("button", { name: "Send the link..." });
    await typing().click(send);
    expect(share).toHaveBeenCalledWith({ title: market().question, url: LINK_URL });
    await typing().click(send);
    await act(async () => {});
    expect(screen.queryByText(/could not open its list/)).not.toBeInTheDocument();
    await typing().click(send);
    expect(await screen.findByText(/could not open its list/)).toBeInTheDocument();
  });
});

describe("the links made so far", () => {
  const OTHER_MEMBER = "b1c2d3e4-0000-4000-8000-000000000099";

  it("tells an admin whose they are, how they stand and when they end", async () => {
    showMarket();
    const emails = ["a@example.org", "b@example.org", "c@example.org", "d@example.org"];
    linksAre(
      shareLink({ createdBy: OTHER_MEMBER, type: "profiles", emails }),
      shareLink({ id: "01a26b00-0000-7000-8000-00000000c002", status: "expired", expiresAt: "2026-11-12T10:00:00Z" }),
      shareLink({ id: "01a26b00-0000-7000-8000-00000000c003", status: "revoked", revokedAt: "2026-11-12T10:00:00Z" }),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    await openLinks();
    expect(screen.getByRole("heading", { name: "Links of this market" })).toBeInTheDocument();
    const [active, expired, revoked] = await rows();
    expect(within(active!).getByText("by another member")).toBeInTheDocument();
    expect(within(active!).getByText("4 addresses")).toBeInTheDocument();
    expect(within(active!).getByText("When revoked")).toBeInTheDocument();
    expect(within(active!).getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    expect(within(expired!).getByText("Expired")).toBeInTheDocument();
    expect(within(expired!).getByText("by you")).toBeInTheDocument();
    expect(within(revoked!).getByText("Revoked")).toBeInTheDocument();
    for (const row of [expired!, revoked!]) expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("revokes one after a question, and keeps it on Keep it", async () => {
    showMarket();
    linksAre(shareLink());
    const revoked: string[] = [];
    server.use(
      contractHandler("revokeShareLink", ({ params }) => {
        revoked.push(params["linkId"]!);
        return reply(204);
      }),
    );
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await typing().click(await screen.findByRole("button", { name: "Revoke" }));
    expect(screen.getByRole("button", { name: "Revoke the link" })).toHaveFocus();
    await typing().click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.getByRole("button", { name: "Revoke" })).toHaveFocus();
    expect(revoked).toEqual([]);

    await typing().click(screen.getByRole("button", { name: "Revoke" }));
    await typing().click(screen.getByRole("button", { name: "Revoke the link" }));
    expect(await screen.findByText("Revoked")).toBeInTheDocument();
    expect(revoked).toEqual([shareLink().id]);
    expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect((await rows())[0]).toHaveFocus();
  });

  it.each([
    ["tenant_not_ready", "The link was not revoked"],
    ["database_unavailable", "It is not known yet whether the link was revoked"],
  ])("says what is known after a revocation failed with %s, and offers it again", async (code, said) => {
    showMarket();
    linksAre(shareLink());
    server.use(contractHandler("revokeShareLink", () => unavailable(code)));
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    await typing().click(await screen.findByRole("button", { name: "Revoke" }));
    await typing().click(screen.getByRole("button", { name: "Revoke the link" }));
    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke" })).toHaveFocus();
  });

  it("reads the list again after a failure", async () => {
    showMarket();
    linksAre(shareLink());
    let down = true;
    server.use(contractHandler("listShareLinks", () => (down ? unavailable("database_unavailable") : reply(200, { items: [shareLink()], nextCursor: null }))));
    renderApp({ user: traderOidc(), path: PATH });
    await openLinks();
    expect(await screen.findByText("Could not load the links")).toBeInTheDocument();
    down = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await rows()).toHaveLength(1);
  });
});

describe("a list of addresses", () => {
  it("is read however it was typed or pasted, each address once", () => {
    expect(readAddresses("Ana@Example.org; marko.kralj+chance@mail.example.org\n\nana@example.org  c@example.si,")).toEqual({
      addresses: ["ana@example.org", "marko.kralj+chance@mail.example.org", "c@example.si"],
      wrong: [],
    });
    expect(readAddresses("Ana Novak <ana@example.org>, Marko <MARKO@example.org>").addresses).toEqual(["ana@example.org", "marko@example.org"]);
    expect(readAddresses(" \n ")).toEqual({ addresses: [], wrong: [] });
  });

  it("says what is no address", () => {
    const long = `${"a".repeat(60)}@${"b".repeat(200)}.org`;
    expect(readAddresses(`ana@localhost, two@@example.org, Ana, x@.org, ${long}`)).toEqual({ addresses: [], wrong: ["ana@localhost", "two@@example.org", "Ana", "x@.org", long] });
  });
});
