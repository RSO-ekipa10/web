import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Market } from "../src/api/markets";
import type { OrderRequest, SaleRequest } from "../src/api/trading";
import { API_BASE, contractHandler, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, order, portfolio, quietHandlers, quote, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

// An answer that never comes, or one of the gateway, is in no contract: those requests are mocked with plain msw.

const typing = () => userEvent.setup({ delay: null });
const PATH = `/markets/${MARKET_ID}`;

const LOST: [string, () => Response][] = [
  ["no answer", () => HttpResponse.error()],
  ["a gateway's 504", () => new HttpResponse("Gateway Timeout", { status: 504 })],
  ["a 500", () => reply(500, problem(500, "Internal Server Error", { code: "internal_error" }))],
  ["a database that went away", () => unavailable("database_unavailable", 1)],
  ["a success nobody can read", () => new HttpResponse("<html></html>", { status: 201, headers: { "Content-Type": "text/html" } })],
  ["a success without a body", () => new HttpResponse(null, { status: 201 })],
];

beforeEach(() => server.use(...quietHandlers()));

/** Mocks a POST with these answers, one per request, the last one again and again; returns what was sent. */
function answers<B>(path: string, ...given: (() => Response)[]) {
  const sent: { key: string | null; body: B }[] = [];
  server.use(
    http.post(`${API_BASE}${path}`, async ({ request }) => {
      sent.push({ key: request.headers.get("Idempotency-Key"), body: (await request.json().catch(() => null)) as B });
      return given[Math.min(sent.length, given.length) - 1]!();
    }),
  );
  return sent;
}

/** What goes with the end of trading goes a render after the market's own words. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("an order whose answer was lost", () => {
  const bought = (status = 201) => () => reply(status, order());

  const closedMarket = market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 });

  afterEach(() => vi.useRealTimers());

  /** Quotes for the amount asked, so an order can be told from another. */
  beforeEach(() =>
    server.use(
      contractHandler("getMarket", () => reply(200, market())),
      contractHandler("getQuote", ({ query }) => reply(200, quote({ amount: Number(query.get("amount")) }))),
    ),
  );

  async function buy(amount: string) {
    const user = typing();
    const form = within(await screen.findByRole("region", { name: "Buy shares" }));
    await user.clear(form.getByLabelText("Credits to spend"));
    await user.type(form.getByLabelText("Credits to spend"), amount);
    await user.click(form.getByRole("button", { name: "Get a quote" }));
    return { form, user, button: await form.findByRole("button", { name: `Buy YES for ${amount} credits` }) };
  }

  it.each(LOST)("is not called refused after %s, and goes again as it was under its key", async (_case, lost) => {
    const sent = answers<OrderRequest>("/v1/trading/orders", lost, bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);

    expect(await form.findByText("It is not known yet whether you bought YES for 30 credits")).toBeInTheDocument();
    expect(form.getByRole("alert")).toHaveTextContent("Send the same order again to find out. That is safe: it is never carried out twice. If the first try did not go through, this one may, but only at an average price of at most 0.6189. This tab may keep the order for a day at most, so look at your portfolio before you buy again.");
    expect(screen.queryByText("Nothing was bought")).not.toBeInTheDocument();
    expect(screen.queryByText(/[Tt]ry again/)).not.toBeInTheDocument();

    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    expect(await form.findByText(/^The first try had gone through, and nothing was bought twice\. You bought 48\.95 YES shares/)).toBeInTheDocument();
    expect(screen.queryByText(/It is not known yet/)).not.toBeInTheDocument();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("stays while the trader starts another one, which is told apart and gets its own key", async () => {
    const sent = answers<OrderRequest>("/v1/trading/orders", () => HttpResponse.error(), bought(), bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const first = await buy("30");
    await first.user.click(first.button);
    await first.form.findByText(/It is not known yet/);
    expect(screen.queryByText(/This is another order/)).not.toBeInTheDocument();

    const { form, user, button } = await buy("50");
    const warning = form.getByText(/^This is another order\. The earlier one may have gone through already\./);
    expect(within(warning).getByRole("link", { name: "your portfolio" })).toHaveAttribute("href", "/portfolio");
    await user.click(button);
    expect(await form.findByText(/^You bought/)).toBeInTheDocument();

    expect(form.getByText("It is not known yet whether you bought YES for 30 credits")).toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    await form.findByText(/^The first try had gone through/);
    expect(sent.map(({ body }) => body.amount)).toEqual([30, 50, 30]);
    expect(sent[2]).toEqual(sent[0]);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it("goes under its key also after the price has moved for a new quote", async () => {
    const sent = answers<OrderRequest>("/v1/trading/orders", () => HttpResponse.error(), bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    await form.findByText(/It is not known yet/);
    server.use(contractHandler("getQuote", () => reply(200, quote({ averagePriceMicro: 700_000 }))));
    await user.click(form.getByRole("button", { name: "Get a quote" }));
    await form.findByText(/^This is another order/);

    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    await form.findByText(/^The first try had gone through/);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("stays unknown when the repeat is refused before trading looked for it", async () => {
    const sent = answers<OrderRequest>("/v1/trading/orders", () => HttpResponse.error(), () => new HttpResponse(null, { status: 429 }), bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    await user.click(await form.findByRole("button", { name: "Send the same order again" }));
    expect(await form.findByText("Too many requests")).toBeInTheDocument();
    expect(form.getByText(/It is not known yet/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing was bought")).not.toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    await form.findByText(/^The first try had gone through/);
    expect(new Set(sent.map(({ key }) => key)).size).toBe(1);
  });

  it("is settled by a refusal of the repeat", async () => {
    answers("/v1/trading/orders", () => HttpResponse.error(), () => reply(409, problem(409, "Conflict", { code: "insufficient_credits", detail: "Too few credits" })));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    await user.click(await form.findByRole("button", { name: "Send the same order again" }));
    expect(await form.findByText("Nothing was bought")).toBeInTheDocument();
    expect(form.queryByText(/It is not known yet/)).not.toBeInTheDocument();
  });

  it("shows the new quote for it when the repeat finds that the price moved, whatever the form holds", async () => {
    answers("/v1/trading/orders", () => HttpResponse.error(), () => reply(409, problem(409, "Conflict", { code: "price_limit_exceeded" })));
    renderApp({ user: traderOidc(), path: PATH });
    const first = await buy("30");
    await first.user.click(first.button);
    await first.form.findByText(/It is not known yet/);
    const { form, user } = await buy("50");
    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    expect(await form.findByRole("button", { name: "Buy YES for 30 credits" })).toBeInTheDocument();
    expect(form.getByText("Nothing was bought, because the price moved since the last quote. This is the new one.")).toBeInTheDocument();
    expect(form.getByLabelText("Credits to spend")).toHaveValue("30");
    expect(form.queryByText(/another order|It is not known yet/)).not.toBeInTheDocument();
  });

  it("tells when a new quote is for the very same order", async () => {
    const sent = answers<OrderRequest>("/v1/trading/orders", () => HttpResponse.error(), bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const first = await buy("30");
    await first.user.click(first.button);
    await first.form.findByText(/It is not known yet/);
    const { form, user, button } = await buy("30");
    expect(form.getByText("This is the same order again, so it is never carried out twice.")).toBeInTheDocument();
    expect(form.queryByText(/This is another order/)).not.toBeInTheDocument();
    await user.click(button);
    expect(await form.findByText(/^The first try had gone through/)).toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
  });

  it("stays, with its button, once a quote finds the market closed", async () => {
    const sent = answers<OrderRequest>("/v1/trading/orders", () => HttpResponse.error(), bought(200));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    await form.findByText(/It is not known yet/);
    server.use(
      contractHandler("getMarket", () => reply(200, closedMarket)),
      contractHandler("getQuote", () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "closed" })),
    );
    await user.click(form.getByRole("button", { name: "Get a quote" }));
    await screen.findByText(/^Trading has ended\./);
    expect(form.getByText("It is not known yet whether you bought YES for 30 credits")).toBeInTheDocument();
    expect(form.queryByLabelText("Credits to spend")).not.toBeInTheDocument();
    expect(form.queryByRole("button", { name: "Get a quote" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sell shares" })).not.toBeInTheDocument();

    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    expect(await form.findByText(/^The first try had gone through, and nothing was bought twice/)).toBeInTheDocument();
    expect(form.queryByText(/It is not known yet/)).not.toBeInTheDocument();
    expect(form.getByRole("heading", { name: "Buy shares" })).toHaveFocus();
    expect(sent[1]).toEqual(sent[0]);
  });

  it("still says that nothing was bought when the repeat is what finds the market closed", async () => {
    answers("/v1/trading/orders", () => HttpResponse.error(), () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "closed" }));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    await form.findByText(/It is not known yet/);
    server.use(contractHandler("getMarket", () => reply(200, closedMarket)));
    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    await screen.findByText(/^Trading has ended\./);
    await settled();
    expect(form.getByText("Nothing was bought")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Buy shares" })).toBeInTheDocument();
    expect(form.queryByRole("button")).not.toBeInTheDocument();
  });

  it("stays when the close time passes while the order is on its way, and says when nothing was bought", async () => {
    // Only Date is faked: the page compares the close time with the clock as it renders.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-06-01T11:59:00Z"));
    server.use(contractHandler("getMarket", () => reply(200, market({ closeTime: "2030-06-01T12:00:00Z" }))));
    const closing = () => {
      vi.setSystemTime(new Date("2030-06-01T12:01:00Z"));
      return HttpResponse.error();
    };
    const sent = answers<OrderRequest>("/v1/trading/orders", closing, () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "open" }));
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    await user.click(button);
    expect(await form.findByText("It is not known yet whether you bought YES for 30 credits")).toBeInTheDocument();

    await user.click(form.getByRole("button", { name: "Send the same order again" }));
    expect(await form.findByText("Nothing was bought")).toBeInTheDocument();
    expect(await screen.findByText(/^Trading ended at the close time/)).toBeInTheDocument();
    expect(form.getByText("Nothing was bought")).toBeInTheDocument();
    expect(form.queryByRole("button")).not.toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
  });

  it("has the balance read again, which shows whether it went through", async () => {
    let reads = 0;
    server.use(contractHandler("getPortfolio", () => (reads++, reply(200, portfolio()))));
    answers("/v1/trading/orders", () => HttpResponse.error());
    renderApp({ user: traderOidc(), path: PATH });
    const { form, user, button } = await buy("30");
    const before = reads;
    await user.click(button);
    await form.findByText(/It is not known yet/);
    await vi.waitFor(() => expect(reads).toBeGreaterThan(before));
  });
});

describe("a sale whose answer was lost", () => {
  const saleQuote = { marketId: MARKET_ID, side: "YES", sharesMicro: 20_000_000, proceedsMicro: 6_800_000, averagePriceMicro: 340_000, costMicro: 13_200_000, fills: [{ priceMicro: 660_000, sharesMicro: 20_000_000, costMicro: 13_200_000 }], tradeSequence: 2 };
  const sale = { ...saleQuote, tradeId: "01a26b00-0000-7000-8000-00000000b002", tradeSequence: 3, executedAt: "2026-12-12T10:00:01Z", balanceMicro: 106_800_000, position: { marketId: MARKET_ID, yesMicro: 0, noMicro: 0 } };

  it.each(LOST)("is not called refused after %s, and goes again as it was, also once the shares are gone", async (_case, lost) => {
    let sold = false;
    server.use(
      contractHandler("getMarket", () => reply(200, market())),
      contractHandler("getSaleQuote", () => reply(200, { ...saleQuote, quotedAt: "2026-12-12T10:00:00Z" })),
      contractHandler("getPortfolio", () =>
        reply(200, portfolio({ positions: sold ? [] : [{ marketId: MARKET_ID, yesMicro: 20_000_000, noMicro: 0, question: null, status: "open", closeTime: null }] })),
      ),
    );
    const sent = answers<SaleRequest>("/v1/trading/sales", () => ((sold = true), lost()), () => reply(200, sale));
    renderApp({ user: traderOidc(), path: PATH });
    const user = typing();
    const form = within(await screen.findByRole("region", { name: "Sell shares" }));
    await user.click(await form.findByRole("button", { name: "All YES shares" }));
    await user.click(form.getByRole("button", { name: "Get a sale quote" }));
    await user.click(await form.findByRole("button", { name: "Sell 20.00 YES shares" }));

    expect(await form.findByText("It is not known yet whether you sold 20 YES shares")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was sold")).not.toBeInTheDocument();
    await form.findByText("You hold 0.00 YES shares.");
    expect(form.getByRole("alert")).toHaveTextContent("so look at your portfolio before you sell again.");
    await user.click(form.getByRole("button", { name: "Send the same sale again" }));
    expect(await form.findByText(/^The first try had gone through, and nothing was sold twice\. You sold 20\.00 YES shares/)).toBeInTheDocument();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("stays, with its button, once the market has closed", async () => {
    server.use(
      contractHandler("getMarket", () => reply(200, market())),
      contractHandler("getSaleQuote", () => reply(200, { ...saleQuote, quotedAt: "2026-12-12T10:00:00Z" })),
      contractHandler("getPortfolio", () =>
        reply(200, portfolio({ positions: [{ marketId: MARKET_ID, yesMicro: 20_000_000, noMicro: 0, question: null, status: "open", closeTime: null }] })),
      ),
    );
    const sent = answers<SaleRequest>("/v1/trading/sales", () => HttpResponse.error(), () => reply(200, sale));
    renderApp({ user: traderOidc(), path: PATH });
    const user = typing();
    const form = within(await screen.findByRole("region", { name: "Sell shares" }));
    const askQuote = async () => {
      await user.click(await form.findByRole("button", { name: "All YES shares" }));
      await user.click(form.getByRole("button", { name: "Get a sale quote" }));
    };
    await askQuote();
    await user.click(await form.findByRole("button", { name: "Sell 20.00 YES shares" }));
    await form.findByText(/It is not known yet/);
    await askQuote();
    expect(await form.findByText("This is the same sale again, so it is never carried out twice.")).toBeInTheDocument();

    server.use(
      contractHandler("getMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }))),
      contractHandler("getSaleQuote", () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "closed" })),
    );
    await askQuote();
    await screen.findByText(/^Trading has ended\./);
    expect(form.queryByLabelText("Shares to sell")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Buy shares" })).not.toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Send the same sale again" }));
    expect(await form.findByText(/^The first try had gone through, and nothing was sold twice/)).toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
  });

  it("still says that nothing was sold when the repeat is what finds the market closed", async () => {
    server.use(
      contractHandler("getMarket", () => reply(200, market())),
      contractHandler("getSaleQuote", () => reply(200, { ...saleQuote, quotedAt: "2026-12-12T10:00:00Z" })),
      contractHandler("getPortfolio", () =>
        reply(200, portfolio({ positions: [{ marketId: MARKET_ID, yesMicro: 20_000_000, noMicro: 0, question: null, status: "open", closeTime: null }] })),
      ),
    );
    answers("/v1/trading/sales", () => HttpResponse.error(), () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "closed" }));
    renderApp({ user: traderOidc(), path: PATH });
    const user = typing();
    const form = within(await screen.findByRole("region", { name: "Sell shares" }));
    await user.click(await form.findByRole("button", { name: "All YES shares" }));
    await user.click(form.getByRole("button", { name: "Get a sale quote" }));
    await user.click(await form.findByRole("button", { name: "Sell 20.00 YES shares" }));
    await form.findByText(/It is not known yet/);
    server.use(contractHandler("getMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }))));
    await user.click(form.getByRole("button", { name: "Send the same sale again" }));
    await screen.findByText(/^Trading has ended\./);
    await settled();
    expect(screen.getByRole("region", { name: "Sell shares" })).toBeInTheDocument();
    expect(form.getByText("Nothing was sold")).toBeInTheDocument();
    expect(form.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("an admin action whose answer was lost", () => {
  const closed = market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 });

  async function closeWith(lost: () => Response, ...reads: Market[]) {
    let count = 0;
    server.use(contractHandler("getMarket", () => reply(200, reads[Math.min(count++, reads.length - 1)])));
    answers(`/v1/markets/${MARKET_ID}/close`, lost);
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    await user.click(await screen.findByRole("button", { name: "Close trading" }));
    await user.click(screen.getByRole("button", { name: "Close it" }));
    return () => count;
  }

  it.each(LOST.slice(0, 5))("is not called undone after %s, and the market is read again", async (_case, lost) => {
    const reads = await closeWith(lost, market());
    expect(await screen.findByText("It is not known yet whether the market was closed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("If nothing has changed, you can safely do the same again: it is never carried out twice.");
    expect(screen.queryByText("The market was not closed")).not.toBeInTheDocument();
    await waitFor(() => expect(reads()).toBe(2));
    expect(screen.getByRole("button", { name: "Close trading" })).toBeInTheDocument();
  });

  it("is known once the market has moved on", async () => {
    await closeWith(() => HttpResponse.error(), market(), closed);
    expect(await screen.findByText("The answer was lost, but the market has moved on: its status is now Closed.")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resolve as YES" })).toBeInTheDocument();
    // The button that was pressed went with the read.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("is not called undone when the repeat finds the market in another state", async () => {
    // The read after the lost answer fails, so the page still offers the action.
    let reads = 0;
    server.use(contractHandler("getMarket", () => (reads++ === 1 ? unavailable("database_unavailable") : reply(200, reads === 1 ? market() : closed))));
    answers(`/v1/markets/${MARKET_ID}/close`, () => HttpResponse.error(), () => reply(409, problem(409, "Conflict", { code: "invalid_state", detail: "The market is closed" })));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    const close = async () => {
      await user.click(await screen.findByRole("button", { name: "Close trading" }));
      await user.click(screen.getByRole("button", { name: "Close it" }));
    };
    await close();
    await screen.findByText("Could not read the market again");
    await close();
    expect(await screen.findByText("The market has changed meanwhile")).toBeInTheDocument();
    expect(screen.queryByText("The market was not closed")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Resolve as YES" })).toBeInTheDocument();
  });

  it("is still called refused when markets says so itself, with a 502 of its own", async () => {
    server.use(
      contractHandler("getMarket", () => reply(200, market({ status: "draft", version: 1, openedAt: null }))),
      contractHandler("openMarket", () => reply(502, problem(502, "Bad Gateway", { code: "funding_rejected", detail: "Trading rejected the funding" }))),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    await user.click(await screen.findByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText("The market was not opened")).toBeInTheDocument();
    expect(screen.queryByText(/It is not known yet/)).not.toBeInTheDocument();
  });
});

it("sends the admin to the drafts when the answer to a new market was lost, since a second try would make a second one", async () => {
  let made = false;
  server.use(contractHandler("listMarkets", ({ query }) => reply(200, { items: made && query.get("status") === "draft" ? [market({ status: "draft", version: 1, openedAt: null })] : [], nextCursor: null })));
  answers("/v1/markets", () => ((made = true), HttpResponse.error()));
  renderApp({ user: tenantAdminOidc(), path: "/markets" });
  const user = typing();
  await user.click(await screen.findByRole("button", { name: "Make a market" }));
  await user.type(screen.getByLabelText("Question"), market().question);
  await user.click(screen.getByRole("button", { name: "Make the draft" }));

  expect(await screen.findByText("It is not known yet whether the market was made")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Look for it among the drafts below before you make it again");
  expect(screen.queryByText("The market was not made")).not.toBeInTheDocument();
  expect(within(await screen.findByRole("table", { name: "Drafts" })).getByRole("link", { name: market().question })).toBeInTheDocument();
  // What was typed is still there.
  expect(screen.getByLabelText("Question")).toHaveValue(market().question);
});
