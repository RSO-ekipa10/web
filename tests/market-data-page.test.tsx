import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PricedMarket } from "../src/api/market-data";
import { linePath } from "../src/pages/markets/price-line";
import { MARKET_ID, pricedMarket, quietHandlers, traderOidc } from "./support/fixtures";
import { fieldError, graphqlHandler, refusal } from "./support/graphql";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const OTHER_ID = "01a26b00-0000-7000-8000-00000000a002";
const RESOLVED_ID = "01a26b00-0000-7000-8000-00000000a003";
const INVALID_ID = "01a26b00-0000-7000-8000-00000000a004";

const listed = (overrides: Partial<PricedMarket> = {}) => {
  const market = pricedMarket({ question: "Will it rain on Friday?", ...overrides });
  return { ...market, status: market.status.toUpperCase() };
};
const page = (items: unknown[], endCursor: string | null = null) => ({ items, pageInfo: { hasNextPage: endCursor !== null, endCursor } });
/** Half a day at 0.50, then a trade at 0.62. */
const steps = (marketId: string, overrides = {}) => ({
  marketId,
  interval: "FIFTEEN_MINUTES",
  from: "2026-12-25T12:00:00.000Z",
  to: "2026-12-26T12:00:00.000Z",
  previousCloseYesMicro: 500_000,
  buckets: [{ start: "2026-12-26T00:00:00.000Z", openYesMicro: 620_000, closeYesMicro: 620_000 }],
  ...overrides,
});

const row = (name: RegExp) => screen.findByRole("row", { name });
const open = () => renderApp({ user: traderOidc(), path: "/market-data" });

beforeEach(() => server.use(...quietHandlers()));

describe("the market overview", () => {
  it("shows each market's price, its change and its line", async () => {
    server.use(
      graphqlHandler({
        markets: () =>
          page([
            listed(),
            listed({ marketId: OTHER_ID, question: "Ship by March?", currentPriceYesMicro: 400_000 }),
            listed({ marketId: RESOLVED_ID, question: "Did it snow?", status: "resolved", outcome: "YES", currentPriceYesMicro: 1_000_000 }),
            listed({ marketId: INVALID_ID, question: "Was it called off?", status: "resolved", outcome: "INVALID", currentPriceYesMicro: 620_000 }),
          ]),
        history: ({ marketId }) => steps(marketId),
      }),
    );
    open();

    const rain = await row(/Will it rain/);
    expect(within(rain).getByRole("link")).toHaveAttribute("href", `/markets/${MARKET_ID}`);
    expect(rain).toHaveTextContent("0.62+0.12");
    const line = within(rain).getByRole("img", { name: "YES price from 0.50 to 0.62" });
    expect(line.querySelector("path")).toHaveAttribute("d", "M0.00 50.00 L50.00 50.00 L51.04 38.00 L100.00 38.00");
    expect(await row(/Ship by March/)).toHaveTextContent("0.40-0.10");
    // What a share paid is no move of the price.
    expect(await row(/Did it snow/)).toHaveTextContent("Resolved: YES");
    expect(await row(/Did it snow/)).toHaveTextContent("1.00-");
    // Its last trade's price is not what a share paid.
    const cells = within(await row(/Was it called off/)).getAllByRole("cell");
    expect(cells.slice(2, 4).map(({ textContent }) => textContent)).toEqual(["-", "-"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("measures a market that opened within the period from its starting price", async () => {
    server.use(
      graphqlHandler({
        markets: () => page([listed()]),
        history: ({ marketId }) => steps(marketId, { previousCloseYesMicro: null, buckets: [{ start: "2026-12-26T00:00:00.000Z", openYesMicro: 350_000, closeYesMicro: 620_000 }] }),
      }),
    );
    open();
    expect(await row(/Will it rain/)).toHaveTextContent("0.62+0.27");
  });

  it("reads the prices of the last 7 days on request", async () => {
    const asked: string[] = [];
    server.use(
      graphqlHandler({
        markets: () => page([listed()]),
        history: ({ marketId, interval }) => {
          asked.push(interval);
          return steps(marketId);
        },
      }),
    );
    open();
    expect(await screen.findByRole("columnheader", { name: "Change in 24 hours" })).toBeInTheDocument();
    await typing().selectOptions(screen.getByLabelText("Period"), "7 days");
    expect(await screen.findByRole("columnheader", { name: "Change in 7 days" })).toBeInTheDocument();
    expect(asked).toEqual(["FIFTEEN_MINUTES", "FOUR_HOURS"]);
  });

  it("adds the next page below the first", async () => {
    server.use(
      graphqlHandler({
        markets: ({ after }) => (after === "next" ? page([listed({ marketId: OTHER_ID, question: "Ship by March?" })]) : page([listed()], "next")),
        history: ({ marketId }) => steps(marketId),
      }),
    );
    open();
    await typing().click(await screen.findByRole("button", { name: "Load more markets" }));
    expect(await row(/Ship by March/)).toHaveTextContent("+0.12");
    expect(await row(/Will it rain/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more markets" })).not.toBeInTheDocument();
  });

  it("keeps the prices while the history is paused, and reads it again on request", async () => {
    let paused = true;
    server.use(
      graphqlHandler({
        markets: () => page([listed()]),
        history: ({ marketId }) => {
          if (paused) throw fieldError("Price history is paused; please try again later", { code: "history_paused", status: 503, retryAfterSeconds: 30 });
          return steps(marketId);
        },
      }),
    );
    open();

    expect(await screen.findByRole("alert")).toHaveTextContent("Some prices over time are not available");
    expect(screen.getByRole("alert")).toHaveTextContent("Price history is paused; please try again later");
    expect(screen.getByRole("alert")).toHaveTextContent("Try again in about 30 seconds.");
    expect(await row(/Will it rain/)).toHaveTextContent("0.62--");

    paused = false;
    await typing().click(screen.getByRole("button", { name: "Read them again" }));
    expect(screen.getByRole("heading", { name: "Market data" })).toHaveFocus();
    expect(await row(/\+0\.12/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the prices when the histories do not come in time", async () => {
    const limits: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const limit = new AbortController();
      if (ms === 5000) limits.push(limit);
      return limit.signal;
    });
    server.use(
      graphqlHandler({
        markets: () => page([listed()]),
        history: () => {
          limits.at(-1)?.abort(new DOMException("late", "TimeoutError"));
          return new Promise(() => {});
        },
      }),
    );
    open();
    expect(await row(/Will it rain/)).toHaveTextContent("0.62--");
    expect(screen.getByRole("alert")).toHaveTextContent("The server took too long to answer");
    expect(screen.queryByText(/may still go through/)).not.toBeInTheDocument();
    timeout.mockRestore();
  });

  it("keeps every page when it reads the failed prices again, and asks for those alone", async () => {
    const ids = Array.from({ length: 23 }, (_, index) => `01a26b00-0000-7000-8000-00000000c0${index + 10}`);
    const pages: Record<string, [number, number, string | null]> = { first: [0, 10, "second"], second: [10, 20, "third"], third: [20, 23, null] };
    let paused = true;
    const asked: string[] = [];
    let reads = 0;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      graphqlHandler({
        markets: ({ after }) => {
          reads += 1;
          const [start, end, next] = pages[after ?? "first"]!;
          return page(ids.slice(start, end).map((marketId) => listed({ marketId, question: `Question ${marketId.slice(-2)}?` })), next);
        },
        history: async ({ marketId }) => {
          // The first market's history is there from the start.
          if (paused && marketId !== ids[0]) throw fieldError("Price history is paused", { code: "history_paused", status: 503 });
          if (!paused) {
            asked.push(marketId);
            await held;
          }
          return steps(marketId);
        },
      }),
    );
    open();
    await typing().click(await screen.findByRole("button", { name: "Load more markets" }));
    await row(/Question 20/);
    await typing().click(screen.getByRole("button", { name: "Load more markets" }));
    await row(/Question 32/);

    paused = false;
    await typing().click(screen.getByRole("button", { name: "Read them again" }));
    expect(screen.getByText("Reading the prices over time...")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(24);
    release();
    await vi.waitFor(() => expect(screen.getAllByRole("row", { name: /\+0\.12/ })).toHaveLength(23));
    expect(screen.queryByText("Reading the prices over time...")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(asked.sort()).toEqual(ids.slice(1));
    expect(reads).toBe(3);
  });

  it("shows why the endpoint refused the request, with a way to try again", async () => {
    server.use(graphqlHandler(() => refusal(503, "tenant_not_ready", "This tenant is still being set up here", { "Retry-After": "7" })));
    open();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the markets");
    expect(alert).toHaveTextContent("This tenant is still being set up here");
    expect(alert).toHaveTextContent("Try again in about 7 seconds.");

    server.use(graphqlHandler({ markets: () => page([]) }));
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No market has been opened in your organization yet.")).toBeInTheDocument();
  });
});

describe("the path of a price line", () => {
  it("spans the plot, with 1 credit at the top", () => {
    expect(
      linePath([
        { time: 1000, yesMicro: 0 },
        { time: 2000, yesMicro: 1_000_000 },
        { time: 5000, yesMicro: 250_000 },
      ]),
    ).toBe("M0.00 100.00 L25.00 0.00 L100.00 75.00");
  });
});
