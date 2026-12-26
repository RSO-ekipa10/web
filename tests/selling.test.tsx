import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sale, SaleQuote, SaleRequest } from "../src/api/trading";
import { API_BASE, contractHandler, problem, reply, unavailable } from "./support/contract";
import { history, market, MARKET_ID, order, organization, portfolio, quietHandlers, quote, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

/** 20 YES shares, for which the offers take 20 NO at 0.66: 34 cents come back for each. */
const saleQuote = (overrides: Partial<SaleQuote> = {}): SaleQuote => ({
  marketId: MARKET_ID,
  side: "YES",
  sharesMicro: 20_000_000,
  proceedsMicro: 6_800_000,
  averagePriceMicro: 340_000,
  costMicro: 13_200_000,
  fills: [{ priceMicro: 660_000, sharesMicro: 20_000_000, costMicro: 13_200_000 }],
  tradeSequence: 2,
  quotedAt: "2026-12-12T10:00:00Z",
  ...overrides,
});

const sale = (overrides: Partial<Sale> = {}): Sale => {
  const { quotedAt: _quotedAt, ...priced } = saleQuote();
  return {
    ...priced,
    tradeId: "01a26b00-0000-7000-8000-00000000b002",
    tradeSequence: 3,
    executedAt: "2026-12-12T10:00:01Z",
    balanceMicro: 106_800_000,
    position: { marketId: MARKET_ID, yesMicro: 28_950_000, noMicro: 0 },
    ...overrides,
  };
};

const holding = (yesMicro: number, noMicro: number, balanceMicro = 100_000_000) =>
  portfolio({ balanceMicro, positions: [{ marketId: MARKET_ID, yesMicro, noMicro, question: market().question, status: "open", closeTime: market().closeTime }] });

/** The market's page of a trader who holds these shares. */
async function openWith(yesMicro: number, noMicro = 0) {
  server.use(contractHandler("getPortfolio", () => reply(200, holding(yesMicro, noMicro))));
  renderApp({ user: traderOidc(), path: `/markets/${MARKET_ID}` });
  return within(await screen.findByRole("region", { name: "Sell shares" }));
}

type Form = Awaited<ReturnType<typeof openWith>>;

async function askQuote(form: Form, shares: string) {
  const user = typing();
  await user.clear(form.getByLabelText("Shares to sell"));
  await user.type(form.getByLabelText("Shares to sell"), shares);
  await user.click(form.getByRole("button", { name: "Get a sale quote" }));
  return user;
}

const sellButton = { name: "Sell 20.00 YES shares" };

beforeEach(() => server.use(...quietHandlers(), contractHandler("getMarket", () => reply(200, market())), contractHandler("getSaleQuote", () => reply(200, saleQuote()))));

it("lets the chart wait for the sale", async () => {
  const asked: (string | null)[] = [];
  server.use(
    contractHandler("sellShares", () => reply(201, sale())),
    contractHandler("market-data:getMarketHistory", ({ query }) => (asked.push(query.get("afterSequence")), reply(200, history()))),
  );
  const form = await openWith(48_950_000);
  const user = await askQuote(form, "20");
  await user.click(await form.findByRole("button", sellButton));
  await vi.waitFor(() => expect(asked).toEqual([null, "3"]));
});

it("goes on waiting for the newest trade when the answer to an older one comes after it", async () => {
  const asked: string[] = [];
  let sales = 0;
  server.use(
    contractHandler("sellShares", () => reply(201, sale({ tradeSequence: ++sales === 1 ? 5 : 3 }))),
    contractHandler("market-data:getMarketHistory", ({ query }) => (asked.push(`${query.get("interval")} ${query.get("afterSequence")}`), reply(200, history()))),
  );
  const form = await openWith(48_950_000);
  for (let round = 1; round <= 2; round += 1) {
    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    await form.findByText(/^You sold/);
  }
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Interval" }), "1 day");
  await vi.waitFor(() => expect(asked).toEqual(["1h null", "1h 5", "1d 5"]));
});

describe("what a trader holds", () => {
  it("shows the balance and the shares of this market, and reads them again after a sale", async () => {
    let sold = false;
    server.use(contractHandler("sellShares", () => ((sold = true), reply(201, sale()))));
    const form = await openWith(48_950_000);
    server.use(contractHandler("getPortfolio", () => reply(200, sold ? holding(28_950_000, 0, 106_800_000) : holding(48_950_000, 0))));
    const figures = within(screen.getByRole("region", { name: "What you hold" }));
    expect(figures.getAllByRole("definition").map((figure) => figure.textContent)).toEqual(["100.00 credits (EUR 1.00)", "48.95", "0.00"]);

    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    await waitFor(() => expect(figures.getAllByRole("definition").map((figure) => figure.textContent)).toEqual(["106.80 credits (EUR 1.06)", "28.95", "0.00"]));
    expect(screen.getByRole("link", { name: "Balance: 106.80 credits" })).toBeInTheDocument();
  });

  it("offers nothing to sell without shares, while buying stays", async () => {
    const form = await openWith(0);
    expect(form.getByText("You hold no shares in this market.")).toBeInTheDocument();
    expect(form.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Buy shares" })).toBeInTheDocument();
  });

  it("says when it cannot be read, and leaves the decision about a sale to trading", async () => {
    server.use(contractHandler("getPortfolio", () => unavailable("database_unavailable")));
    renderApp({ user: traderOidc(), path: `/markets/${MARKET_ID}` });
    expect(await screen.findByText("Could not read what you hold")).toBeInTheDocument();
    const form = within(screen.getByRole("region", { name: "Sell shares" }));
    await askQuote(form, "20");
    expect(await form.findByRole("button", sellButton)).toBeInTheDocument();
  });
});

it("sells shares just bought although what is held could not be read again", async () => {
  let bought = false;
  server.use(
    contractHandler("getQuote", () => reply(200, quote())),
    contractHandler("placeOrder", () => {
      bought = true;
      return reply(201, order({ position: { marketId: MARKET_ID, yesMicro: 53_950_000, noMicro: 0 } }));
    }),
    contractHandler("sellShares", () => reply(201, sale())),
  );
  const form = await openWith(5_000_000);
  server.use(contractHandler("getPortfolio", () => (bought ? unavailable("database_unavailable") : reply(200, holding(5_000_000, 0)))));
  const user = typing();
  const buying = within(screen.getByRole("region", { name: "Buy shares" }));
  await user.type(buying.getByLabelText("Credits to spend"), "30");
  await user.click(buying.getByRole("button", { name: "Get a quote" }));
  await user.click(await buying.findByRole("button", { name: /^Buy YES/ }));
  expect(await screen.findByText("Could not read what you hold")).toBeInTheDocument();

  await askQuote(form, "20");
  await user.click(await form.findByRole("button", sellButton));
  expect(await form.findByText(/^You sold 20\.00 YES shares/)).toBeInTheDocument();
});

describe("selling shares", () => {
  it("quotes, then sells with a key and the least it may bring", async () => {
    const sales: { body: SaleRequest; key: string | null }[] = [];
    server.use(
      contractHandler("getSaleQuote", ({ query }) => {
        expect(Object.fromEntries(query)).toEqual({ marketId: MARKET_ID, side: "YES", sharesMicro: "20000000" });
        return reply(200, saleQuote());
      }),
      contractHandler("sellShares", ({ body, request }) => {
        sales.push({ body: body as SaleRequest, key: request.headers.get("Idempotency-Key") });
        return reply(201, sale());
      }),
    );
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "20");

    expect(await form.findByText("6.80 credits", { selector: "dd" })).toBeInTheDocument();
    expect(form.getByText("0.34", { selector: "dd" })).toBeInTheDocument();
    expect(form.getByText("The sale goes through only when it brings at least 6.73 credits.")).toBeInTheDocument();
    expect(sales).toEqual([]);

    await user.click(form.getByRole("button", sellButton));
    expect(await form.findByRole("status")).toHaveTextContent(
      "You sold 20.00 YES shares for 6.80 credits, 0.34 each on average. You now hold 28.95 YES and 0.00 NO; your balance is 106.80 credits (EUR 1.06).",
    );
    expect(sales).toEqual([{ body: { marketId: MARKET_ID, side: "YES", sharesMicro: 20_000_000, minProceedsMicro: 6_732_000 }, key: expect.stringMatching(/.{8,}/) }]);
    expect(form.queryByRole("button", sellButton)).not.toBeInTheDocument();
    // The button that was pressed is gone; the keyboard goes on in the form.
    await waitFor(() => expect(form.getByRole("button", { name: "Get a sale quote" })).toHaveFocus());
  });

  it("starts with the side that is held, and gives every last share on one tap", async () => {
    const asked: string[] = [];
    server.use(
      contractHandler("getSaleQuote", ({ query }) => {
        asked.push(`${query.get("side")} ${query.get("sharesMicro")}`);
        return reply(200, saleQuote({ side: "NO", sharesMicro: 131_578_947, proceedsMicro: 50_000_000, averagePriceMicro: 380_000 }));
      }),
    );
    const form = await openWith(0, 131_578_947);
    expect(form.getByRole("radio", { name: "NO" })).toBeChecked();
    await typing().click(form.getByRole("button", { name: "All NO shares" }));
    expect(form.getByLabelText("Shares to sell")).toHaveValue("131.578947");
    await typing().click(form.getByRole("button", { name: "Get a sale quote" }));
    expect(await form.findByRole("button", { name: "Sell 131.57 NO shares" })).toBeInTheDocument();
    expect(asked).toEqual(["NO 131578947"]);
  });

  it("keeps the answer on the page when the last share is sold", async () => {
    let sold = false;
    server.use(contractHandler("sellShares", () => ((sold = true), reply(201, sale({ position: { marketId: MARKET_ID, yesMicro: 0, noMicro: 0 } })))));
    const form = await openWith(20_000_000);
    server.use(contractHandler("getPortfolio", () => reply(200, sold ? portfolio({ balanceMicro: 106_800_000 }) : holding(20_000_000, 0))));
    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    expect(await form.findByText("You hold 0.00 YES shares.")).toBeInTheDocument();
    expect(form.getByText(/^You sold 20\.00 YES shares/)).toBeInTheDocument();
  });

  it.each([
    ["1.5e3", "Enter a number of shares, with at most six decimals."],
    ["48.950001", "You hold only 48.95 YES shares."],
  ])("asks for no quote for %s", async (text, words) => {
    let quotes = 0;
    server.use(contractHandler("getSaleQuote", () => (quotes++, reply(200, saleQuote()))));
    const form = await openWith(48_950_000);
    await askQuote(form, text);
    expect(form.getByRole("alert")).toHaveTextContent(words);
    expect(form.getByLabelText("Shares to sell")).toHaveAttribute("aria-invalid", "true");
    expect(quotes).toBe(0);
  });

  it("drops the error about one side's shares when the other side is chosen", async () => {
    const form = await openWith(5_000_000, 48_950_000);
    const user = await askQuote(form, "20");
    expect(form.getByRole("alert")).toHaveTextContent("You hold only 5 YES shares.");
    await user.click(form.getByRole("radio", { name: "NO" }));
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hides a quote once the side or the shares change", async () => {
    const form = await openWith(48_950_000, 5_000_000);
    const user = await askQuote(form, "20");
    await form.findByRole("button", sellButton);
    await user.click(form.getByRole("radio", { name: "NO" }));
    expect(form.queryByRole("button", { name: /^Sell / })).not.toBeInTheDocument();
    await user.click(form.getByRole("radio", { name: "YES" }));
    expect(form.getByRole("button", sellButton)).toBeInTheDocument();
    await user.type(form.getByLabelText("Shares to sell"), "1");
    expect(form.queryByRole("button", { name: /^Sell / })).not.toBeInTheDocument();
  });

  it.each([
    ["a 503 that sold nothing", () => unavailable("orders_paused", 1), sellButton],
    ["a 503 that may have sold", () => unavailable("database_unavailable", 1), { name: "Send the same sale again" }],
    ["no answer at all", () => HttpResponse.error(), { name: "Send the same sale again" }],
  ])("sends the same sale under the same key after %s, and the next one under a new key", async (_case, lost, again) => {
    const sent: string[] = [];
    let first = true;
    // Plain msw: an answer that never comes is in no contract.
    server.use(
      http.post(`${API_BASE}/v1/trading/sales`, async ({ request }) => {
        sent.push(`${request.headers.get("Idempotency-Key")} ${await request.text()}`);
        if (!first) return reply(201, sale());
        first = false;
        return lost();
      }),
    );
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    await form.findByRole("alert");
    await user.click(form.getByRole("button", again));
    await form.findByText(/^You sold/);

    await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[1]).toBe(sent[0]);
    expect(sent[2]).not.toBe(sent[0]);
  });

  it("shows the new quote when the sale would bring less than the limit, and sells at the new one", async () => {
    const minima: (number | undefined)[] = [];
    let quotes = 0;
    const lower = saleQuote({ proceedsMicro: 6_000_000, averagePriceMicro: 300_000, tradeSequence: 4 });
    server.use(
      contractHandler("getSaleQuote", () => reply(200, ++quotes === 1 ? saleQuote() : lower)),
      contractHandler("sellShares", ({ body }) => {
        minima.push((body as SaleRequest).minProceedsMicro);
        return minima.length === 1
          ? reply(409, { ...problem(409, "Conflict", { code: "proceeds_below_minimum", detail: "The proceeds would be below minProceedsMicro; nothing was sold" }), quote: lower })
          : reply(201, sale({ proceedsMicro: 6_000_000 }));
      }),
    );
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    expect(await form.findByText("Nothing was sold, because the price moved since the last quote. This is the new one.")).toBeInTheDocument();
    expect(form.getByText("6.00 credits", { selector: "dd" })).toBeInTheDocument();
    expect(form.queryByText("Nothing was sold")).not.toBeInTheDocument();

    await user.click(form.getByRole("button", sellButton));
    expect(await form.findByText(/^You sold 20\.00 YES shares for 6\.00 credits/)).toBeInTheDocument();
    expect(minima).toEqual([6_732_000, 5_940_000]);
  });

  it.each([
    ["insufficient_shares", 409, "You hold fewer shares than that. The page now reads again what you hold."],
    ["insufficient_liquidity", 409, "The offers cannot take this many shares right now. Try fewer."],
    ["tenant_suspended", 403, "Your organization is suspended, so nothing can be sold until the platform operator reactivates it."],
  ])("explains a refusal with %s and drops the quote", async (code, status, advice) => {
    server.use(contractHandler("sellShares", () => reply(status, problem(status, "Refused", { code, detail: "Refused" }))));
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "20");
    await user.click(await form.findByRole("button", sellButton));
    expect(await form.findByText("Nothing was sold")).toBeInTheDocument();
    expect(form.getByText(advice)).toBeInTheDocument();
    expect(form.queryByRole("button", sellButton)).not.toBeInTheDocument();
  });

  it("says how many shares the offers take, and quotes those on request", async () => {
    server.use(
      contractHandler("getSaleQuote", ({ query }) =>
        query.get("sharesMicro") === "40000000"
          ? reply(409, { ...problem(409, "Conflict", { code: "insufficient_liquidity", detail: "The offers cannot take these shares now" }), maxSharesMicro: 20_000_000 })
          : reply(200, saleQuote()),
      ),
    );
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "40");
    expect(await form.findByText("At most 20 shares can be sold right now.")).toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Get a quote for 20 shares" }));
    expect(await form.findByRole("button", sellButton)).toBeInTheDocument();
    expect(form.getByLabelText("Shares to sell")).toHaveValue("20");
  });

  it("names a limit too small for two decimals", async () => {
    server.use(contractHandler("getSaleQuote", () => reply(409, { ...problem(409, "Conflict", { code: "insufficient_liquidity", detail: "The offers cannot take these shares now" }), maxSharesMicro: 5_000 })));
    const form = await openWith(48_950_000);
    await askQuote(form, "20");
    expect(await form.findByText("At most 0.005 shares can be sold right now.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Get a quote for 0.005 shares" })).toBeInTheDocument();
  });

  it("says so when the offers take nothing, or the shares would bring nothing", async () => {
    let quotes = 0;
    server.use(
      contractHandler("getSaleQuote", () =>
        ++quotes === 1
          ? reply(409, { ...problem(409, "Conflict", { code: "insufficient_liquidity", detail: "No offers" }), maxSharesMicro: 0 })
          : reply(200, saleQuote({ proceedsMicro: 0, averagePriceMicro: 0 })),
      ),
    );
    const form = await openWith(48_950_000);
    await askQuote(form, "20");
    expect(await form.findByText("The offers cannot take any shares right now. Try again in a moment.")).toBeInTheDocument();
    await askQuote(form, "20");
    expect(await form.findByText("These shares would bring nothing right now, so they cannot be sold.")).toBeInTheDocument();
    expect(form.queryByRole("button", sellButton)).not.toBeInTheDocument();
  });

  it("reads the market again when trading says it is no longer open", async () => {
    server.use(contractHandler("sellShares", () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open", detail: "The market is closed" }), marketStatus: "closed" })));
    const form = await openWith(48_950_000);
    const user = await askQuote(form, "20");
    server.use(contractHandler("getMarket", () => reply(200, market({ status: "closed", closedAt: "2026-12-12T10:05:00Z", version: 3 }))));
    await user.click(await form.findByRole("button", sellButton));
    const notice = await screen.findByText(/^Trading has ended\./);
    expect(screen.queryByRole("region", { name: "Sell shares" })).not.toBeInTheDocument();
    await waitFor(() => expect(notice).toHaveFocus());
  });

  it("quotes but does not sell while the organization is suspended", async () => {
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ status: "suspended" })], nextCursor: null, identityPending: false })));
    const form = await openWith(48_950_000);
    expect(await form.findByText("No selling while the organization is suspended. Quotes still work.")).toBeInTheDocument();
    await askQuote(form, "20");
    expect(await form.findByRole("button", sellButton)).toBeDisabled();
  });
});
