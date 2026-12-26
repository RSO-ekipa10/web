import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { contractHandler, pricesUnavailable, reply, unavailable } from "./support/contract";
import { payout, portfolio, pricedMarket, quietHandlers, tenantAdminOidc, trade, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const MARKET = "8a3e5d10-4b6c-4f2e-9a71-0c5d3b2e1f48";
const OTHER_MARKET = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";
const PAST_MARKET = "2c3d4e5f-6071-4829-9bac-1d2e3f4a5b6c";
const stat = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

beforeEach(() => server.use(...quietHandlers()));

describe("portfolio", () => {
  it("shows the balance, what may be withdrawn and the markets with shares, and no funded markets to a trader", async () => {
    server.use(
      contractHandler("getPortfolio", () =>
        reply(
          200,
          portfolio({
            balanceMicro: 1_250_500_000,
            withdrawableCredits: 1250,
            positions: [
              { marketId: MARKET, yesMicro: 12_509_999, noMicro: 0, question: "Will it rain on Friday?", status: "open", closeTime: "2099-12-20T12:00:00Z" },
              { marketId: OTHER_MARKET, yesMicro: 0, noMicro: 3_000_000, question: null, status: null, closeTime: null },
            ],
          }),
        ),
      ),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    const table = await screen.findByRole("table", { name: "The markets you hold shares in" });
    expect(stat("Balance")).toBe("1,250.50 credits (EUR 12.50)");
    expect(stat("You can withdraw")).toBe("1,250.00 credits (EUR 12.50)");
    // Shares print like the buy form's: two decimals, rounded down.
    const rain = within(table).getByRole("row", { name: /Will it rain on Friday/ });
    expect(within(rain).getByText("12.50")).toBeInTheDocument();
    expect(within(rain).getByText("0.00")).toBeInTheDocument();
    expect(within(rain).getByText("Open")).toHaveClass("pill", "pill-open");
    const unknown = within(table).getByRole("row", { name: new RegExp(OTHER_MARKET) });
    expect(within(unknown).getByText("Unknown yet")).toHaveClass("pill", "pill-unknown");
    expect(within(unknown).getByText("3.00")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Markets you funded" })).not.toBeInTheDocument();
  });

  it("shows a tenant admin the markets funded and what came back", async () => {
    server.use(
      contractHandler("getPortfolio", () =>
        reply(
          200,
          portfolio({
            fundedMarkets: [
              { marketId: MARKET, question: "Will it rain on Friday?", status: "resolved", fundingMicro: 5_000_000_000, returnedMicro: 1_200_000_000, settledAt: "2026-12-21T12:00:00Z" },
              { marketId: OTHER_MARKET, question: "Ship by March?", status: "open", fundingMicro: 2_000_000_000, returnedMicro: null, settledAt: null },
            ],
          }),
        ),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: "/portfolio" });

    const table = await screen.findByRole("table", { name: "The markets you funded" });
    expect(within(table).getByRole("row", { name: /Will it rain/ })).toHaveTextContent("5,000.00 credits (EUR 50.00)1,200.00 credits (EUR 12.00)Resolved");
    expect(within(table).getByRole("row", { name: /Ship by March/ })).toHaveTextContent("Not settled yet");
    expect(screen.getByText(/You hold no shares yet/)).toBeInTheDocument();
  });

  it("shows a market still open past its close time as trading ended", async () => {
    server.use(
      contractHandler("getPortfolio", () =>
        reply(
          200,
          portfolio({
            positions: [
              { marketId: PAST_MARKET, yesMicro: 0, noMicro: 4_000_000, question: "Did it snow in 2020?", status: "open", closeTime: "2020-01-01T12:00:00Z" },
              { marketId: MARKET, yesMicro: 1_000_000, noMicro: 0, question: "Will it rain on Friday?", status: "open", closeTime: "2099-12-20T12:00:00Z" },
            ],
          }),
        ),
      ),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    const table = await screen.findByRole("table", { name: "The markets you hold shares in" });
    const ended = within(within(table).getByRole("row", { name: /Did it snow/ })).getByText("Trading ended");
    expect(ended).toHaveClass("pill", "pill-ended");
    expect(within(within(table).getByRole("row", { name: /Will it rain/ })).getByText("Open")).toHaveClass("pill-open");
  });

  it("says when nothing is funded yet, and shows a 503 with a way to try again", async () => {
    let down = true;
    server.use(contractHandler("getPortfolio", () => (down ? unavailable("trading_unavailable", 4) : reply(200, portfolio({ fundedMarkets: [] })))));
    renderApp({ user: tenantAdminOidc(), path: "/portfolio" });

    expect(await screen.findByText("Your portfolio could not be loaded")).toBeInTheDocument();
    down = false;
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You have not funded a market yet.")).toBeInTheDocument();
  });
});

describe("the prices of the portfolio", () => {
  const position = (overrides = {}) => ({ marketId: MARKET, yesMicro: 10_000_000, noMicro: 0, question: "Will it rain on Friday?", status: "open" as const, closeTime: "2099-12-20T12:00:00Z", ...overrides });
  const rowOf = async (name: RegExp) => within(await screen.findByRole("table", { name: "The markets you hold shares in" })).findByRole("row", { name });

  it("come in one request that names each market once, those with shares first", async () => {
    const asked: string[] = [];
    server.use(
      contractHandler("getPortfolio", () =>
        reply(200, portfolio({ positions: [position()], recentTrades: [trade({ marketId: OTHER_MARKET }), trade({ tradeId: "t-2", marketId: MARKET })], payouts: [payout({ marketId: PAST_MARKET })] })),
      ),
      contractHandler("market-data:listMarkets", ({ query }) => {
        asked.push(query.toString());
        return reply(200, { items: [pricedMarket({ marketId: MARKET })], nextCursor: null });
      }),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    expect(await rowOf(/6.20 credits/)).toBeInTheDocument();
    expect(asked.map((query) => new URLSearchParams(query).get("ids"))).toEqual([`${MARKET},${OTHER_MARKET},${PAST_MARKET}`]);
  });

  it("value the shares of each side, and all of them together", async () => {
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ positions: [position({ noMicro: 5_000_000 }), position({ marketId: OTHER_MARKET, question: null, yesMicro: 0, noMicro: 3_000_000 })] }))),
      contractHandler("market-data:listMarkets", () =>
        reply(200, { items: [pricedMarket({ marketId: MARKET }), pricedMarket({ marketId: OTHER_MARKET, question: "Ship by March?", currentPriceYesMicro: 250_000 })], nextCursor: null }),
      ),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    // 10 YES at 0.62 and 5 NO at 0.38; 3 NO at 0.75.
    expect(await rowOf(/8.10 credits/)).toHaveTextContent("Will it rain on Friday?10.005.00YES 0.62, NO 0.388.10 credits");
    expect(await rowOf(/Ship by March/)).toHaveTextContent("0.003.00NO 0.752.25 credits");
    expect(stat("Your shares at current prices")).toBe("10.35 credits (EUR 0.10)");
    expect(screen.getByText(/The value is an estimate, your shares at that price: a sale can pay less/)).toBeInTheDocument();
  });

  it.each([
    ["market-data does not know it", []],
    ["it was resolved INVALID and pays back what was paid", [pricedMarket({ marketId: OTHER_MARKET, status: "resolved", outcome: "INVALID" })]],
  ])("leave a market without a value, and the sum out, when %s", async (_why, others) => {
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ positions: [position(), position({ marketId: OTHER_MARKET, question: "Ship by March?" })] }))),
      contractHandler("market-data:listMarkets", () => reply(200, { items: [pricedMarket({ marketId: MARKET }), ...others], nextCursor: null })),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    expect(await rowOf(/6.20 credits/)).toBeInTheDocument();
    expect(await rowOf(/Ship by March/)).toHaveTextContent("Ship by March?10.000.00--Open");
    expect(screen.queryByText("Your shares at current prices")).not.toBeInTheDocument();
  });

  it("may be missing: the rest shows, and they are read again on request", async () => {
    let away = true;
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ positions: [position()], recentTrades: [trade({ marketId: OTHER_MARKET })] }))),
      contractHandler("market-data:listMarkets", () =>
        away ? pricesUnavailable() : reply(200, { items: [pricedMarket({ marketId: MARKET }), pricedMarket({ marketId: OTHER_MARKET, question: "Ship by March?" })], nextCursor: null }),
      ),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    expect(await screen.findByText(/The current prices, and the questions of some markets, are not available/)).toBeInTheDocument();
    expect(await rowOf(/Will it rain/)).toHaveTextContent("10.000.00--Open");
    const trades = screen.getByRole("table", { name: /Your recent trades/ });
    expect(within(trades).getByRole("link", { name: OTHER_MARKET })).toHaveAttribute("href", `/markets/${OTHER_MARKET}`);

    away = false;
    await typing().click(screen.getByRole("button", { name: "Read the prices again" }));
    expect(screen.getByRole("heading", { name: "Your markets" })).toHaveFocus();
    expect(await rowOf(/6.20 credits/)).toBeInTheDocument();
    expect(within(trades).getByRole("link", { name: "Ship by March?" })).toBeInTheDocument();
    expect(screen.queryByText(/are not available/)).not.toBeInTheDocument();
  });

  it("are not asked for when the portfolio names no market", async () => {
    let asked = 0;
    server.use(
      contractHandler("market-data:listMarkets", () => {
        asked += 1;
        return reply(200, { items: [], nextCursor: null });
      }),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    expect(await screen.findByText("You have not traded yet.")).toBeInTheDocument();
    expect(screen.getByText("No market has paid you yet.")).toBeInTheDocument();
    expect(asked).toBe(0);
  });

  it("are asked for 100 markets at most, which is all market-data takes", async () => {
    const positions = Array.from({ length: 101 }, (_, index) => position({ marketId: `8a3e5d10-4b6c-4f2e-9a71-${String(index).padStart(12, "0")}`, question: `Question ${index}` }));
    const sizes: number[] = [];
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ positions }))),
      contractHandler("market-data:listMarkets", ({ query }) => {
        const ids = (query.get("ids") ?? "").split(",");
        sizes.push(ids.length);
        return reply(200, { items: ids.map((marketId) => pricedMarket({ marketId })), nextCursor: null });
      }),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    expect(await screen.findAllByText("6.20 credits")).toHaveLength(100);
    expect(sizes).toEqual([100]);
  });
});

describe("the trades and payouts of the portfolio", () => {
  it("say what was bought and paid, and what was sold and received", async () => {
    server.use(
      contractHandler("getPortfolio", () =>
        reply(
          200,
          portfolio({ recentTrades: [trade({ tradeId: "t-2", kind: "sale", side: "NO", sharesMicro: 20_000_000, costMicro: 13_200_000, proceedsMicro: 6_800_000, averagePriceMicro: 340_000 }), trade()] }),
        ),
      ),
      contractHandler("market-data:listMarkets", () => reply(200, { items: [pricedMarket({ question: "Will it rain on Friday?" })], nextCursor: null })),
    );
    renderApp({ user: traderOidc(), path: "/portfolio" });

    await screen.findAllByRole("link", { name: "Will it rain on Friday?" });
    const [, sale, buy] = within(screen.getByRole("table", { name: /Your recent trades/ })).getAllByRole("row");
    expect(sale).toHaveTextContent("Will it rain on Friday?Sold NO20.000.34Received 6.80");
    expect(buy).toHaveTextContent("Will it rain on Friday?Bought YES48.950.61Paid 30.00");
  });

  it("tell winnings, a lost position, a refund and returned funding apart", async () => {
    server.use(
      contractHandler("getPortfolio", () =>
        reply(
          200,
          portfolio({
            fundedMarkets: [{ marketId: PAST_MARKET, question: "Did it snow?", status: "resolved", fundingMicro: 5_000_000_000, returnedMicro: 1_200_000_000, settledAt: "2026-12-21T12:00:00Z" }],
            payouts: [
              payout(),
              payout({ marketId: MARKET, amountMicro: 0, outcome: "NO" }),
              payout({ marketId: OTHER_MARKET, kind: "refund", amountMicro: 12_000_000, outcome: "INVALID" }),
              payout({ marketId: PAST_MARKET, kind: "returned", amountMicro: 1_200_000_000, outcome: null }),
            ],
          }),
        ),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: "/portfolio" });

    const rows = within(await screen.findByRole("table", { name: /What settled markets paid you/ })).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("WinningsYES48.95");
    expect(rows[2]).toHaveTextContent("Nothing wonNO0.00");
    expect(rows[3]).toHaveTextContent("RefundINVALID12.00");
    // The question of a funded market is trading's own, so it needs no price.
    expect(rows[4]).toHaveTextContent("Did it snow?Funding returned-1,200.00");
    // An admin does not trade.
    expect(screen.queryByRole("heading", { name: "Recent trades" })).not.toBeInTheDocument();
  });
});
