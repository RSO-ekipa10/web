import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { CreateMarketRequest } from "../src/api/markets";
import { localFieldValue } from "../src/lib/local-time";
import { API_BASE, contractHandler, pricesUnavailable, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, organization, otherOrganization, pricedMarket, quietHandlers, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

beforeEach(() => server.use(...quietHandlers()));

const SECOND_ID = "01a26b00-0000-7000-8000-00000000a002";
const DRAFT_ID = "01a26b00-0000-7000-8000-00000000a003";

const SNOW = { question: "Will it snow in Ljubljana on 24 December?" };

/** A table's rows as their cells' text. */
async function rows(name = "Markets of the organization") {
  const table = await screen.findByRole("table", { name });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));
}

const headers = () => screen.getAllByRole("columnheader").map((cell) => cell.textContent);
const page = (items: unknown[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

describe("the market list", () => {
  it("shows a trader the markets with their YES price and what was traded, each linked to its page", async () => {
    server.use(
      contractHandler("market-data:listMarkets", () =>
        page([pricedMarket(), pricedMarket({ marketId: SECOND_ID, ...SNOW, status: "resolved", outcome: "NO", currentPriceYesMicro: 0, volumeMicro: 999_999 })]),
      ),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await rows()).toEqual([
      [market().question, "Open", expect.any(String), "0.62", "1,250.50 credits"],
      // Rounded down: 0.999999 credits are not one credit.
      [SNOW.question, "Resolved: NO", expect.any(String), "0.00", "0.99 credits"],
    ]);
    expect(headers()).toEqual(["Question", "Status", "Trading closes", "YES price", "Traded"]);
    expect(screen.getByRole("link", { name: market().question })).toHaveAttribute("href", `/markets/${MARKET_ID}`);
    expect(screen.queryByRole("button", { name: "Make a market" })).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Markets of the organization" });
    expect(within(table).getByText("Open")).toHaveClass("pill", "pill-open");
    expect(within(table).getByText("Resolved: NO")).toHaveClass("pill", "pill-resolved", "pill-no");
    // Only an open market says how far away its close is.
    expect(within(table).getAllByText(/^in /)).toHaveLength(1);
  });

  it("shows no price for a market resolved as invalid, whose shares paid none", async () => {
    server.use(contractHandler("market-data:listMarkets", () => page([pricedMarket({ status: "resolved", outcome: "INVALID", currentPriceYesMicro: 620_000 })])));
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await rows()).toEqual([[market().question, "Resolved: INVALID", expect.any(String), "-", "1,250.50 credits"]]);
  });

  it("shows an open market past its close time as trading ended, with no countdown", async () => {
    server.use(contractHandler("market-data:listMarkets", () => page([pricedMarket({ closeTime: "2020-01-01T12:00:00Z" }), pricedMarket({ marketId: SECOND_ID, ...SNOW })])));
    renderApp({ user: traderOidc(), path: "/markets" });

    const table = await screen.findByRole("table", { name: "Markets of the organization" });
    const [, past, open] = within(table).getAllByRole("row");
    expect(within(past!).getByText("Trading ended")).toHaveClass("pill", "pill-ended");
    expect(within(past!).queryByText(/ago$/)).not.toBeInTheDocument();
    expect(within(open!).getByText("Open")).toHaveClass("pill", "pill-open");
    expect(within(open!).getByText(/^in /)).toBeInTheDocument();
  });

  it("reads further pages on request", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      contractHandler("market-data:listMarkets", ({ query }) => {
        cursors.push(query.get("cursor"));
        return query.get("cursor") === null ? page([pricedMarket()], "next-1") : page([pricedMarket({ marketId: SECOND_ID, ...SNOW })]);
      }),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    await typing().click(await screen.findByRole("button", { name: "Load more markets" }));
    expect(await screen.findByRole("link", { name: SNOW.question })).toBeInTheDocument();
    expect(await rows()).toHaveLength(2);
    expect(cursors).toEqual([null, "next-1"]);
  });

  it("shows a tenant admin the drafts and the markets being opened, with their funding, above the others", async () => {
    server.use(
      contractHandler("listMarkets", ({ query }) =>
        query.get("status") === "draft"
          ? page([market({ id: DRAFT_ID, ...SNOW, status: "draft", version: 1, openedAt: null })])
          : page([market({ id: SECOND_ID, status: "opening", fundingAmount: 2500, openedAt: null })]),
      ),
      contractHandler("market-data:listMarkets", () => page([pricedMarket()])),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await rows("Drafts")).toEqual([[SNOW.question, "Draft", expect.any(String), "1,000 credits"]]);
    expect(await rows("Markets being opened")).toEqual([[market().question, "Opening", expect.any(String), "2,500 credits"]]);
    expect(await rows()).toEqual([[market().question, "Open", expect.any(String), "0.62", "1,250.50 credits"]]);
  });

  it("narrows the list to one status, a trader's never to the drafts", async () => {
    const asked: (string | null)[] = [];
    server.use(contractHandler("market-data:listMarkets", ({ query }) => (asked.push(query.get("status")), page([]))));
    renderApp({ user: traderOidc(), path: "/markets" });

    const filter = await screen.findByRole("combobox", { name: "Show" });
    expect(within(filter).getAllByRole("option").map((option) => option.textContent)).toEqual(["All markets", "Open", "Closed", "Resolved"]);
    expect(await screen.findByText("No market is open in your organization yet.")).toBeInTheDocument();
    await typing().selectOptions(filter, "Resolved");
    expect(await screen.findByText("There are no resolved markets.")).toBeInTheDocument();
    expect(asked).toEqual([null, "resolved"]);
  });

  it("gives a tenant admin the drafts alone, and says when there are none", async () => {
    const asked: (string | null)[] = [];
    server.use(contractHandler("listMarkets", ({ query }) => (asked.push(query.get("status")), page([]))));
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    await typing().selectOptions(await screen.findByRole("combobox", { name: "Show" }), "Draft");
    expect(await screen.findByText("There are no drafts.")).toBeInTheDocument();
    expect(asked.at(-1)).toBe("draft");
  });

  it("names the organization of the session, the one a new market goes into", async () => {
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: [organization({ role: "tenant-admin" }), otherOrganization()], nextCursor: null, identityPending: false }),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await screen.findByText("Markets of Acme Traders")).toBeInTheDocument();
    expect(screen.queryByText("Markets of Globex")).not.toBeInTheDocument();
  });

  it.each([
    ["a trader", traderOidc, "No market is open in your organization yet."],
    ["a tenant admin", tenantAdminOidc, "No market has been opened yet. Make a draft, then open it so the members can trade."],
  ])("tells %s when there is none", async (_who, session, text) => {
    renderApp({ user: session(), path: "/markets" });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});

describe("the market list while market-data is away", () => {
  const away = () => contractHandler("market-data:listMarkets", () => pricesUnavailable());

  it("comes from the markets service without prices, says so, and has them again on request", async () => {
    let reads = 0;
    server.use(
      contractHandler("market-data:listMarkets", () => (++reads === 1 ? pricesUnavailable() : page([pricedMarket()]))),
      contractHandler("listMarkets", () => page([market()])),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await rows()).toEqual([[market().question, "Open", expect.any(String)]]);
    expect(headers()).not.toContain("YES price");
    expect(screen.getByText(/The prices are not available right now/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await typing().click(screen.getByRole("button", { name: "Read the prices again" }));
    expect(await screen.findByText("0.62")).toBeInTheDocument();
    expect(screen.queryByText(/The prices are not available right now/)).not.toBeInTheDocument();
  });

  it("comes from the markets service when market-data cannot be reached at all", async () => {
    server.use(
      http.get(`${API_BASE}/v1/market-data/markets`, () => HttpResponse.error()),
      contractHandler("listMarkets", () => page([market()])),
    );
    renderApp({ user: traderOidc(), path: "/markets" });
    expect(await rows()).toHaveLength(1);
  });

  it("reads the next pages from the service the first one came from", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      away(),
      contractHandler("listMarkets", ({ query }) => {
        if (query.get("status") !== "open") return page([]);
        cursors.push(query.get("cursor"));
        return query.get("cursor") === null ? page([market()], "next-1") : page([market({ id: SECOND_ID, ...SNOW })]);
      }),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    await typing().selectOptions(await screen.findByRole("combobox", { name: "Show" }), "Open");
    await typing().click(await screen.findByRole("button", { name: "Load more open markets" }));
    expect(await screen.findByRole("link", { name: SNOW.question })).toBeInTheDocument();
    expect(cursors).toEqual([null, "next-1"]);
  });

  it("does not show a tenant admin the drafts twice", async () => {
    const draft = market({ id: DRAFT_ID, ...SNOW, status: "draft", version: 1, openedAt: null });
    server.use(
      away(),
      contractHandler("listMarkets", ({ query }) => page(query.get("status") === "draft" ? [draft] : query.get("status") === "opening" ? [] : [draft, market()])),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await rows()).toEqual([[market().question, "Open", expect.any(String)]]);
    expect(await rows("Drafts")).toHaveLength(1);
  });

  it("does not cover up a refusal", async () => {
    let asked = 0;
    server.use(
      contractHandler("market-data:listMarkets", () => reply(403, problem(403, "Forbidden", { code: "forbidden", detail: "The token does not belong to a tenant", instance: "/v1/market-data/markets" }))),
      contractHandler("listMarkets", () => (asked++, page([market()]))),
    );
    renderApp({ user: traderOidc(), path: "/markets" });
    expect(await screen.findByText("Could not load the markets")).toBeInTheDocument();
    expect(asked).toBe(0);
  });

  it("says so when the markets service fails as well, and reads the list again on request", async () => {
    let reads = 0;
    server.use(
      away(),
      contractHandler("listMarkets", () => (++reads === 1 ? unavailable("database_unavailable") : page([market()]))),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await screen.findByText("Could not load the markets")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await rows()).toHaveLength(1);
  });
});

describe("making a market", () => {
  async function openForm() {
    renderApp({ user: tenantAdminOidc(), path: "/markets" });
    await typing().click(await screen.findByRole("button", { name: "Make a market" }));
    return screen.getByRole("form", { name: "New market" });
  }

  const field = (label: string) => screen.getByLabelText(label);
  const setValue = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

  it("checks every field before it sends anything", async () => {
    let sent = 0;
    server.use(contractHandler("createMarket", () => (sent++, reply(201, market()))));
    await openForm();
    setValue("Question", "Rain?");
    setValue("Trading closes", localFieldValue(new Date(Date.now() + 60_000)));
    setValue("Starting price of YES", "1.20");
    setValue("Funding in credits", "50");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(screen.getByText("Ask in 10 to 200 characters.")).toBeInTheDocument();
    expect(screen.getByText("Pick a time at least 5 minutes from now.")).toBeInTheDocument();
    expect(screen.getByText("Enter a price from 0.01 to 0.99, with at most two decimals.")).toBeInTheDocument();
    expect(screen.getByText("Enter whole credits from 100 to 100,000.")).toBeInTheDocument();
    expect(field("Question")).toHaveAttribute("aria-invalid", "true");
    expect(sent).toBe(0);
  });

  it("refuses a close time more than 366 days ahead and a field without a date", async () => {
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    setValue("Trading closes", localFieldValue(new Date(Date.now() + 400 * 24 * 3_600_000)));
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(screen.getByText("Pick a time within 366 days.")).toBeInTheDocument();

    setValue("Trading closes", "");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(screen.getByText("Pick a date and a time.")).toBeInTheDocument();
  });

  it("sends the draft and opens the new market's page", async () => {
    const bodies: CreateMarketRequest[] = [];
    server.use(
      contractHandler("createMarket", ({ body }) => {
        bodies.push(body as CreateMarketRequest);
        return reply(201, market({ status: "draft", version: 1, openedAt: null }), { headers: { Location: `/v1/markets/${MARKET_ID}` } });
      }),
      contractHandler("getMarket", () => reply(200, market({ status: "draft", version: 1, openedAt: null }))),
    );
    await openForm();
    const closes = localFieldValue(new Date(Date.now() + 30 * 24 * 3_600_000));
    setValue("Question", "  Will the ECB cut its interest rates by 31 March 2027?  ");
    setValue("Description (optional)", "Decided by the ECB's press release.");
    setValue("Trading closes", closes);
    setValue("Starting price of YES", ".35");
    expect(screen.getByText("NO starts at 0.65.")).toBeInTheDocument();
    setValue("Funding in credits", "1500");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
    expect(screen.getByText("The market is a draft. Open it to fund it from your balance and let the members trade.")).toBeInTheDocument();
    expect(bodies).toEqual([
      {
        question: "Will the ECB cut its interest rates by 31 March 2027?",
        description: "Decided by the ECB's press release.",
        // The field's local time as the instant.
        closeTime: new Date(closes).toISOString(),
        startingPrice: 0.35,
        fundingAmount: 1500,
        sharing: { whoMayShare: "members", linkTypes: ["members"] },
      },
    ]);
  });

  describe("who may share it", () => {
    const QUESTION = "Will the ECB cut its interest rates by 31 March 2027?";

    /** Opens the form with a question, and collects the sharing of each draft it sends. */
    async function formWithSharing() {
      const sent: unknown[] = [];
      server.use(
        contractHandler("createMarket", ({ body }) => {
          sent.push((body as CreateMarketRequest).sharing);
          return reply(201, market({ status: "draft", version: 1, openedAt: null }), { headers: { Location: `/v1/markets/${MARKET_ID}` } });
        }),
        contractHandler("getMarket", () => reply(200, market({ status: "draft", version: 1, openedAt: null }))),
      );
      await openForm();
      setValue("Question", QUESTION);
      return sent;
    }

    it("sends the chosen people and kinds of link", async () => {
      const sent = await formWithSharing();
      const user = typing();
      await user.selectOptions(field("Who may share it by link"), "Tenant admins only");
      const kinds = within(screen.getByRole("group", { name: "A link may be for" }));
      // Picked in another order than the service lists them.
      await user.click(kinds.getByRole("checkbox", { name: "Everyone who has the link" }));
      await user.click(kinds.getByRole("checkbox", { name: "Chosen people" }));
      await user.click(kinds.getByRole("checkbox", { name: "Members of the organization" }));
      await user.click(screen.getByRole("button", { name: "Make the draft" }));

      await screen.findByRole("heading", { level: 1, name: QUESTION });
      expect(sent).toEqual([{ whoMayShare: "admins", linkTypes: ["profiles", "everyone"] }]);
    });

    it("asks for no kind of link when nobody may share it", async () => {
      const sent = await formWithSharing();
      await typing().selectOptions(field("Who may share it by link"), "Nobody");
      expect(screen.queryByRole("group", { name: "A link may be for" })).not.toBeInTheDocument();
      await typing().click(screen.getByRole("button", { name: "Make the draft" }));

      await screen.findByRole("heading", { level: 1, name: QUESTION });
      expect(sent).toEqual([{ whoMayShare: "none", linkTypes: [] }]);
    });

    it("wants one kind of link when somebody may share it", async () => {
      const sent = await formWithSharing();
      await typing().click(screen.getByRole("checkbox", { name: "Members of the organization" }));
      await typing().click(screen.getByRole("button", { name: "Make the draft" }));

      expect(screen.getByRole("alert")).toHaveTextContent("Pick at least one, or let nobody share it.");
      expect(screen.getByRole("group", { name: "A link may be for" })).toHaveAccessibleDescription("Pick at least one, or let nobody share it.");
      expect(sent).toEqual([]);
    });
  });

  it("shows the service's field errors under their fields", async () => {
    server.use(
      contractHandler("createMarket", () =>
        reply(400, problem(400, "Bad Request", { code: "validation_failed", detail: "The request is invalid", errors: [{ field: "body.closeTime", message: "is too soon" }] })),
      ),
    );
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(await screen.findByText("is too soon")).toBeInTheDocument();
    expect(field("Trading closes")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("The market was not made")).toBeInTheDocument();
  });

  it("explains a refusal for a suspended organization", async () => {
    server.use(contractHandler("createMarket", () => reply(403, problem(403, "Forbidden", { code: "tenant_suspended", detail: "The organization is suspended" }))));
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(await screen.findByText(/Your organization is suspended/)).toBeInTheDocument();
  });

  it("closes on Cancel without sending anything, and gives the focus back to the button that opened it", async () => {
    let sent = 0;
    server.use(contractHandler("createMarket", () => (sent++, reply(201, market()))));
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form", { name: "New market" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toHaveFocus();
    expect(sent).toBe(0);
  });

  it("puts the focus in its first field, and closes on Escape as well", async () => {
    await openForm();
    expect(field("Question")).toHaveFocus();
    await typing().keyboard("{Escape}");

    expect(screen.queryByRole("form", { name: "New market" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toHaveFocus();
  });

  it("makes no market while the organization is suspended, and says why", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await screen.findByText("No new markets while the organization is suspended.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toBeDisabled();
  });
});
