import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PricedMarket } from "../src/api/market-data";
import type { Market } from "../src/api/markets";
import { formatDateTime } from "../src/lib/format";
import { priceLine } from "../src/pages/markets/price-line";
import { CATCH_UP_PAUSE_MS, CATCH_UP_READS } from "../src/pages/markets/use-price";
import { useFakeClock } from "./support/clock";
import { contractHandler, pricesUnavailable, problem, reply } from "./support/contract";
import { bucket, history, market, MARKET_ID, order, pricedMarket, quietHandlers, quote, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const at = (value: string) => Date.parse(value);

describe("the points of the price line", () => {
  it("move within an interval with trades and stay in between, up to the end of the range", () => {
    expect(priceLine(history())).toEqual([
      { time: at("2026-11-11T10:00:00Z"), yesMicro: 500_000 },
      { time: at("2026-11-11T11:00:00Z"), yesMicro: 580_000 },
      { time: at("2026-11-12T09:00:00Z"), yesMicro: 580_000 },
      { time: at("2026-11-12T10:00:00Z"), yesMicro: 620_000 },
      { time: at("2026-11-12T12:00:00Z"), yesMicro: 620_000 },
    ]);
  });

  it("start at the price before the range when there is one", () => {
    const line = priceLine(history({ from: "2026-11-12T08:00:00Z", previousCloseYesMicro: 580_000, buckets: [bucket()] }));
    expect(line[0]).toEqual({ time: at("2026-11-12T08:00:00Z"), yesMicro: 580_000 });
    expect(line).toHaveLength(4);
  });

  it("end with the range, also inside an interval that is not over", () => {
    const line = priceLine(history({ to: "2026-11-12T09:20:00Z" }));
    expect(line.at(-1)).toEqual({ time: at("2026-11-12T09:20:00Z"), yesMicro: 620_000 });
  });

  it("are a flat line without a trade in the range, and none without any price", () => {
    expect(priceLine(history({ previousCloseYesMicro: 580_000, buckets: [] })).map((point) => point.yesMicro)).toEqual([580_000, 580_000]);
    expect(priceLine(history({ buckets: [] }))).toEqual([]);
  });
});

describe("the price of a market", () => {
  beforeEach(() => server.use(...quietHandlers()));

  function open(overrides: Partial<Market> = {}, session = traderOidc) {
    server.use(contractHandler("getMarket", () => reply(200, market(overrides))));
    renderApp({ user: session(), path: `/markets/${MARKET_ID}` });
    return screen.findByRole("region", { name: "Price" });
  }
  const chart = () => screen.findByRole("img", { name: /^YES price over time/ });
  const figure = (term: string) => screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent;
  const notFound = () => reply(404, problem(404, "Not Found", { code: "not_found", detail: "There is no such market", instance: `/v1/market-data/markets/${MARKET_ID}` }));

  it("shows YES and NO, what was traded and the history in a picture, a sentence and a table", async () => {
    await open();
    const picture = await chart();
    expect(figure("YES price")).toBe("0.62");
    expect(figure("NO price")).toBe("0.38");
    expect(figure("Traded")).toBe("1,250.50 credits (EUR 12.50) in 2 trades");
    expect(screen.getByText("Current price", { selector: ".odds-caption" })).toBeInTheDocument();

    const [first, last] = [formatDateTime("2026-11-11T10:00:00Z"), formatDateTime("2026-11-12T12:00:00Z")];
    expect(picture).toHaveAccessibleName(`YES price over time: 0.50 on ${first}, 0.62 on ${last}, never below 0.50 or above 0.62.`);
    // 26 hours wide, 0 to 1 credit high, measured from the top.
    expect(picture.querySelector(".chart-line")).toHaveAttribute("d", "M0.00 50.00 L3.85 42.00 L88.46 42.00 L92.31 38.00 L100.00 38.00");

    await userEvent.click(screen.getByText("Show the numbers"));
    const rows = within(screen.getByRole("table", { name: "YES price per interval, the newest first" })).getAllByRole("row").slice(1);
    expect(rows.map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent))).toEqual([
      [formatDateTime("2026-11-12T09:00:00Z"), "0.62", "0.62", "0.62", "0.62", "250.50", "1"],
      [first, "0.50", "0.58", "0.50", "0.58", "1,000.00", "1"],
    ]);
  });

  it("reads another interval, with every page of a long history", async () => {
    const asked: string[] = [];
    server.use(
      contractHandler("market-data:getMarketHistory", ({ query }) => {
        asked.push(`${query.get("interval")} ${query.get("cursor")}`);
        if (query.get("interval") !== "1m") return reply(200, history());
        return reply(200, query.get("cursor") === null ? history({ interval: "1m", nextCursor: "next-1" }) : history({ interval: "1m", buckets: [bucket({ start: "2026-11-12T11:00:00Z", closeYesMicro: 700_000, highYesMicro: 700_000 })] }));
      }),
    );
    await open();
    await chart();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Interval" }), "1 minute");
    expect(await screen.findByRole("img", { name: /, 0\.70 on .+ or above 0\.70\.$/ })).toBeInTheDocument();
    expect(asked).toEqual(["1h null", "1m null", "1m next-1"]);
  });

  it("calls the price of a closed market the last one", async () => {
    server.use(contractHandler("market-data:getMarket", () => reply(200, pricedMarket({ status: "closed", closedAt: "2026-11-13T10:00:00Z" }))));
    await open({ status: "closed", closedAt: "2026-11-13T10:00:00Z", version: 3 }, tenantAdminOidc);
    await chart();
    expect(figure("Last YES price")).toBe("0.62");
    expect(screen.queryByText("Current price")).not.toBeInTheDocument();
  });

  it("asks for no price before the market is open", async () => {
    server.use(contractHandler("getMarket", () => reply(200, market({ status: "draft", version: 1, openedAt: null }))));
    renderApp({ user: tenantAdminOidc(), path: `/markets/${MARKET_ID}` });
    expect(await screen.findByText("Starting price", { selector: ".odds-caption" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Price" })).not.toBeInTheDocument();
  });

  it("leaves buying alone when market-data fails, and reads the price again on request", async () => {
    let reads = 0;
    server.use(contractHandler("market-data:getMarket", () => (++reads === 1 ? pricesUnavailable() : reply(200, pricedMarket()))));
    await open();
    expect(await screen.findByText("The price is not available")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Buy shares" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read the price again" }));
    expect(await chart()).toBeInTheDocument();
    expect(screen.queryByText("The price is not available")).not.toBeInTheDocument();
  });

  it("still shows the price while the history is paused", async () => {
    server.use(contractHandler("market-data:getMarketHistory", () => pricesUnavailable("history_paused")));
    await open();
    expect(await screen.findByText("The price history is not available")).toBeInTheDocument();
    expect(figure("YES price")).toBe("0.62");
  });

  it("waits for the news of an opening to arrive", async () => {
    useFakeClock();
    let reads = 0;
    server.use(contractHandler("market-data:getMarket", () => (++reads < 3 ? notFound() : reply(200, pricedMarket()))));
    await open();
    expect(await screen.findByText("Waiting for the market's first price...")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    expect(await chart()).toBeInTheDocument();
    expect(reads).toBe(3);
  });

  /** An admin's page of a market that the button ends, while market-data answers with these states in turn. */
  async function end(before: Partial<Market>, button: string, confirm: string, ...states: Partial<PricedMarket>[]) {
    let reads = 0;
    server.use(
      contractHandler("closeMarket", () => reply(200, market(CLOSED))),
      contractHandler("resolveMarket", () => reply(200, market(RESOLVED))),
      contractHandler("market-data:getMarket", () => reply(200, pricedMarket(states[Math.min(reads++, states.length - 1)]))),
    );
    await open(before, tenantAdminOidc);
    await chart();
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole("button", { name: button }));
    await user.click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: confirm }));
    return { reads: () => reads, user };
  }
  const CLOSED = { status: "closed", closedAt: "2026-11-13T10:00:00Z", version: 3 } as const;
  const RESOLVED = { ...CLOSED, status: "resolved", outcome: "YES", resolvedAt: "2026-11-13T11:00:00Z", version: 4 } as const;
  const WON = { ...RESOLVED, currentPriceYesMicro: 1_000_000 };

  it("waits for the last price after the market is closed", async () => {
    useFakeClock();
    const { reads } = await end({}, "Close trading", "Close it", {}, {}, { ...CLOSED, lastPriceYesMicro: 700_000, currentPriceYesMicro: 700_000 });
    expect(await screen.findByText("Waiting for the market's last price...")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    await vi.waitFor(() => expect(figure("Last YES price")).toBe("0.70"));
    expect(screen.queryByText(/^Waiting|from before the market/)).not.toBeInTheDocument();
    expect(reads()).toBe(3);
  });

  it("waits for the final price after the market is resolved", async () => {
    useFakeClock();
    // Before it, market-data also had the market as open for a while.
    const { reads } = await end(CLOSED, "Resolve as YES", "Resolve as YES", CLOSED, {}, WON);
    expect(await screen.findByText("Waiting for the market's last price...")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    await vi.waitFor(() => expect(figure("YES price")).toBe("1.00"));
    expect(figure("NO price")).toBe("0.00");
    expect(reads()).toBe(3);
  });

  it("shows the price from before the end as such when the last one does not come, and reads again on request", async () => {
    useFakeClock();
    const { reads, user } = await end(CLOSED, "Resolve as YES", "Resolve as YES", CLOSED, CLOSED, CLOSED, CLOSED, CLOSED, CLOSED, WON);
    for (let read = 1; read < CATCH_UP_READS; read += 1) {
      await vi.waitFor(() => expect(reads()).toBeGreaterThanOrEqual(1 + read));
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    }
    expect(await screen.findByText(/^This is the price from before the market was resolved\./)).toBeInTheDocument();
    expect(figure("Last YES price")).toBe("0.62");
    await act(() => vi.advanceTimersByTimeAsync(10 * CATCH_UP_PAUSE_MS));
    expect(reads()).toBe(1 + CATCH_UP_READS);

    await user.click(screen.getByRole("button", { name: "Read the price again" }));
    await vi.waitFor(() => expect(figure("YES price")).toBe("1.00"));
    expect(screen.queryByText(/from before the market/)).not.toBeInTheDocument();
  });

  it("stops waiting after a while and offers to look again", async () => {
    useFakeClock();
    let reads = 0;
    server.use(contractHandler("market-data:getMarket", () => (reads++, notFound())));
    await open();
    for (let read = 1; read < CATCH_UP_READS; read += 1) {
      await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(read));
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    }
    expect(await screen.findByText(/The price of this market is not here yet/)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10 * CATCH_UP_PAUSE_MS));
    expect(reads).toBe(CATCH_UP_READS);
  });
});

describe("the chart after a trade", () => {
  beforeEach(() => server.use(...quietHandlers()));

  const updating = () =>
    reply(409, { ...problem(409, "Conflict", { code: "updating", detail: "The trade is not included yet", instance: `/v1/market-data/markets/${MARKET_ID}` }), lastTradeSequence: 2 });
  const chartUpTo = (price: string) => screen.findByRole("img", { name: new RegExp(`above ${price.replace(".", "\\.")}\\.$`) });
  const after = history({ buckets: [bucket({ closeYesMicro: 640_000, highYesMicro: 640_000 })] });

  /** Buys on the open page, with market-data's answers to reads that name the trade; gives the reads it got and the price in the others. */
  async function buy(answers: { price: () => Response; history: () => Response }) {
    const asked: string[] = [];
    const others = { priceMicro: 620_000 };
    server.use(
      contractHandler("getMarket", () => reply(200, market())),
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => reply(201, order())),
      contractHandler("market-data:getMarket", ({ query }) => {
        asked.push(`price ${query.get("afterSequence")}`);
        return query.has("afterSequence") ? answers.price() : reply(200, pricedMarket({ lastPriceYesMicro: others.priceMicro, currentPriceYesMicro: others.priceMicro }));
      }),
      contractHandler("market-data:getMarketHistory", ({ query }) => {
        asked.push(`history ${query.get("afterSequence")}`);
        return query.has("afterSequence") ? answers.history() : reply(200, history());
      }),
    );
    renderApp({ user: traderOidc(), path: `/markets/${MARKET_ID}` });
    await chartUpTo("0.62");
    const user = userEvent.setup({ delay: null });
    const form = within(screen.getByRole("region", { name: "Buy shares" }));
    await user.type(form.getByLabelText("Credits to spend"), "30");
    await user.click(form.getByRole("button", { name: "Get a quote" }));
    await user.click(await form.findByRole("button", { name: /^Buy YES/ }));
    await form.findByText(/^You bought/);
    return { asked, others, user };
  }

  it("keeps the old price until both reads include the trade", async () => {
    useFakeClock();
    let reads = 0;
    // The price has the trade at once, the history one read later.
    const { asked } = await buy({ price: () => reply(200, pricedMarket({ lastPriceYesMicro: 640_000, currentPriceYesMicro: 640_000 })), history: () => (++reads === 1 ? updating() : reply(200, after)) });
    expect(await screen.findByText("Waiting for your trade to reach the chart...")).toBeInTheDocument();
    expect(screen.getByText("YES price", { selector: "dt" }).nextElementSibling).toHaveTextContent("0.62");

    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    expect(await chartUpTo("0.64")).toBeInTheDocument();
    expect(screen.getByText("YES price", { selector: "dt" }).nextElementSibling).toHaveTextContent("0.64");
    expect(screen.queryByText("Waiting for your trade to reach the chart...")).not.toBeInTheDocument();
    const sequence = order().tradeSequence;
    expect(asked.toSorted()).toEqual([`history ${sequence}`, `history ${sequence}`, "history null", `price ${sequence}`, `price ${sequence}`, "price null"]);
  });

  it("says after a while that the trade is made and the chart is not there yet, and reads again on request", async () => {
    useFakeClock();
    let behind = true;
    const answer = (body: () => Response) => () => (behind ? updating() : body());
    const { asked, user } = await buy({ price: answer(() => reply(200, pricedMarket())), history: answer(() => reply(200, after)) });
    const reads = () => asked.filter((read) => read.startsWith("price") && !read.endsWith("null")).length;
    for (let read = 1; read < CATCH_UP_READS; read += 1) {
      await vi.waitFor(() => expect(reads()).toBeGreaterThanOrEqual(read));
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    }
    expect(await screen.findByText(/^The price and the chart are still being updated\. Your trade is made/)).toBeInTheDocument();
    expect(await chartUpTo("0.62")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10 * CATCH_UP_PAUSE_MS));
    expect(reads()).toBe(CATCH_UP_READS);

    behind = false;
    await user.click(screen.getByRole("button", { name: "Read the price again" }));
    expect(screen.getByRole("heading", { name: "Price" })).toHaveFocus();
    expect(await chartUpTo("0.64")).toBeInTheDocument();
    expect(screen.queryByText(/still being updated/)).not.toBeInTheDocument();
  });

  it("shows the newest price without the trade when the trade does not come", async () => {
    useFakeClock();
    const { asked, others } = await buy({ price: updating, history: updating });
    // Somebody else has traded since the page was opened.
    others.priceMicro = 700_000;
    const reads = () => asked.filter((read) => read.startsWith("price") && !read.endsWith("null")).length;
    for (let read = 1; read < CATCH_UP_READS; read += 1) {
      await vi.waitFor(() => expect(reads()).toBeGreaterThanOrEqual(read));
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_PAUSE_MS));
    }
    expect(await screen.findByText(/^The price and the chart are still being updated\. Your trade is made/)).toBeInTheDocument();
    expect(screen.getByText("YES price", { selector: "dt" }).nextElementSibling).toHaveTextContent("0.70");
    expect(asked.filter((read) => read === "price null")).toHaveLength(2);
  });
});
