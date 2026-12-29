import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Market } from "../src/api/markets";
import type { OrderRequest } from "../src/api/trading";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, order, organization, portfolio, quietHandlers, quote, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const PATH = `/markets/${MARKET_ID}`;
const keyOf = (request: Request) => request.headers.get("Idempotency-Key") ?? "";

beforeEach(() => server.use(...quietHandlers()));

function showMarket(...reads: Market[]) {
  let count = 0;
  server.use(contractHandler("getMarket", () => reply(200, reads[Math.min(count++, reads.length - 1)])));
  return () => count;
}

const form = () => screen.findByRole("region", { name: "Buy shares" });

async function askQuote(side: "YES" | "NO", amount: string) {
  const user = typing();
  const region = await form();
  await user.click(within(region).getByRole("radio", { name: side }));
  await user.clear(within(region).getByLabelText("Credits to spend"));
  await user.type(within(region).getByLabelText("Credits to spend"), amount);
  await user.click(within(region).getByRole("button", { name: "Get a quote" }));
  return user;
}

describe("buying shares", () => {
  it("quotes, buys with a key and a price limit, and tells the header to read the balance again", async () => {
    const orders: { body: OrderRequest; key: string }[] = [];
    let portfolioReads = 0;
    showMarket(market());
    server.use(
      contractHandler("getQuote", ({ query }) => {
        expect(Object.fromEntries(query)).toEqual({ marketId: MARKET_ID, side: "YES", amount: "30" });
        return reply(200, quote());
      }),
      contractHandler("placeOrder", ({ body, request }) => {
        orders.push({ body: body as OrderRequest, key: keyOf(request) });
        return reply(201, order());
      }),
      contractHandler("getPortfolio", () => (portfolioReads++, reply(200, portfolio()))),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    expect(await screen.findByText("48.95 YES")).toBeInTheDocument();
    expect(screen.getByText("0.61", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("30.00 credits", { selector: "dd" })).toBeInTheDocument();
    // The limit sent, 618,999, rounded down: two decimals would round it up to a price trading refuses.
    expect(screen.getByText("The buy goes through only at an average price of at most 0.6189.")).toBeInTheDocument();

    const before = portfolioReads;
    await user.click(screen.getByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText(/You bought 48.95 YES shares for 30.00 credits, 0.61 each on average/)).toBeInTheDocument();
    expect(screen.getByText(/You now hold 48.95 YES and 0.00 NO; your balance is 2,470.00 credits \(EUR 24.70\)\./)).toBeInTheDocument();
    expect(orders).toEqual([{ body: { marketId: MARKET_ID, side: "YES", amount: 30, maxAveragePriceMicro: 618_999 }, key: expect.stringMatching(/.{8,}/) }]);
    await vi.waitFor(() => expect(portfolioReads).toBeGreaterThan(before));
  });

  it("takes a quick amount and says what the shares pay if the side wins", async () => {
    showMarket(market());
    server.use(
      contractHandler("getQuote", ({ query }) => {
        expect(Object.fromEntries(query)).toEqual({ marketId: MARKET_ID, side: "NO", amount: "50" });
        return reply(200, quote({ side: "NO", amount: 50, sharesMicro: 131_578_947, costMicro: 50_000_000, averagePriceMicro: 380_000, worstPriceMicro: 390_000 }));
      }),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = typing();
    const region = await form();
    await user.click(within(region).getByRole("radio", { name: "NO" }));
    // A market funded with 1,000 credits takes about 60 a side, so every shortcut fits it.
    expect(within(screen.getByRole("group", { name: "Quick amounts" })).getAllByRole("button").map((chip) => chip.textContent)).toEqual(["10", "20", "30", "50"]);
    await user.click(within(region).getByRole("button", { name: "50" }));
    expect(within(region).getByLabelText("Credits to spend")).toHaveValue("50");
    await user.click(within(region).getByRole("button", { name: "Get a quote" }));
    // A winning share pays one credit, so the payout is the shares, rounded down as they are.
    expect(await screen.findByText("If NO wins", { selector: "dt" })).toBeInTheDocument();
    expect(screen.getByText("131.57 credits", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy NO for 50 credits" })).toBeInTheDocument();
  });

  it("checks the amount before asking for a quote", async () => {
    let quotes = 0;
    showMarket(market());
    server.use(contractHandler("getQuote", () => (quotes++, reply(200, quote()))));
    renderApp({ user: traderOidc(), path: PATH });

    await askQuote("YES", "2.5");
    expect(screen.getByText("Enter a whole number of credits from 1 to 1,000,000.")).toBeInTheDocument();
    expect(quotes).toBe(0);
  });

  it("drops the amount's error once another amount is picked, and states the rule once", async () => {
    showMarket(market());
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "0");
    const field = screen.getByLabelText("Credits to spend");
    expect(field).toHaveAccessibleDescription("1 credit is 1 euro cent. Enter a whole number of credits from 1 to 1,000,000.");
    await user.click(within(screen.getByRole("group", { name: "Quick amounts" })).getByRole("button", { name: "20" }));
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).toHaveAccessibleDescription("20 credits (EUR 0.20). 1 credit is 1 euro cent.");
  });

  it("hides a quote once the side or the amount changes", async () => {
    showMarket(market());
    server.use(contractHandler("getQuote", () => reply(200, quote())));
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    expect(await screen.findByRole("button", { name: "Buy YES for 30 credits" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "NO" }));
    expect(screen.queryByRole("button", { name: /^Buy / })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "YES" }));
    await user.type(screen.getByLabelText("Credits to spend"), "0");
    expect(screen.queryByRole("button", { name: /^Buy / })).not.toBeInTheDocument();
  });

  it("sends the same order again under the same key after a 503 that bought nothing, and a new buy under a new key", async () => {
    const keys: string[] = [];
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1 ? unavailable("orders_paused", 1) : reply(201, order());
      }),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText("Nothing was bought")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText(/You bought/)).toBeInTheDocument();

    await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    await vi.waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("sends one order for a double click", async () => {
    let orders = 0;
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => (orders++, reply(201, order()))),
    );
    renderApp({ user: traderOidc(), path: PATH });
    const user = await askQuote("YES", "30");
    await user.dblClick(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText(/You bought/)).toBeInTheDocument();
    expect(orders).toBe(1);
  });

  it("shows the new quote when the price moved past the limit, and buys at the new limit", async () => {
    const limits: (number | undefined)[] = [];
    let quotes = 0;
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => (++quotes === 1 ? reply(200, quote()) : reply(200, quote({ averagePriceMicro: 640_000, sharesMicro: 46_870_000, tradeSequence: 3 })))),
      contractHandler("placeOrder", ({ body }) => {
        limits.push((body as OrderRequest).maxAveragePriceMicro);
        return limits.length === 1
          ? reply(409, { ...problem(409, "Conflict", { code: "price_limit_exceeded", detail: "The average price would exceed the limit" }), quote: quote({ averagePriceMicro: 640_000 }) })
          : reply(201, order({ averagePriceMicro: 640_000, sharesMicro: 46_870_000 }));
      }),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText("Nothing was bought, because the price moved since the last quote. This is the new one.")).toBeInTheDocument();
    expect(screen.getByText("46.87 YES")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was bought")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText(/You bought 46.87 YES shares/)).toBeInTheDocument();
    expect(limits).toEqual([618_999, 646_400]);
  });

  it.each([
    ["insufficient_credits", "Your balance is too low for this amount."],
    ["insufficient_liquidity", "The offers cannot take this many credits right now. Try a smaller amount."],
  ])("explains a refusal with %s", async (code, advice) => {
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => reply(409, problem(409, "Conflict", { code, detail: "Refused" }))),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText("Nothing was bought")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(advice.replace(/\./g, "\\.")))).toBeInTheDocument();
    // The refused quote goes with its button: buying it again would only be refused again.
    expect(screen.queryByRole("button", { name: /^Buy / })).not.toBeInTheDocument();
    expect(screen.queryByText("Average price", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("says how much the offers can take, and quotes that amount on request", async () => {
    const asked: string[] = [];
    showMarket(market());
    server.use(
      contractHandler("getQuote", ({ query }) => {
        asked.push(`${query.get("side")} ${query.get("amount")}`);
        return query.get("amount") === "100"
          ? reply(409, { ...problem(409, "Conflict", { code: "insufficient_liquidity", detail: "The offers of the market maker cannot fill this amount now" }), maxAmount: 62 })
          : reply(200, quote({ side: "NO", amount: 62, costMicro: 62_000_000, sharesMicro: 101_639_344 }));
      }),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("NO", "100");
    expect(await screen.findByText("No quote")).toBeInTheDocument();
    expect(screen.getByText("At most 62 credits can be bought right now.")).toBeInTheDocument();
    expect(screen.queryByText(/Try a smaller amount/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Get a quote for 62 credits" }));
    expect(await screen.findByRole("button", { name: "Buy NO for 62 credits" })).toBeInTheDocument();
    expect(screen.getByLabelText("Credits to spend")).toHaveValue("62");
    expect(screen.getByRole("radio", { name: "NO" })).toBeChecked();
    expect(screen.queryByText("No quote")).not.toBeInTheDocument();
    expect(asked).toEqual(["NO 100", "NO 62"]);
  });

  it("keeps the quote when the trades of a day are used up, and says when there is room", async () => {
    const detail = "You have reached the limit of 300 trades in 24 hours; nothing was traded";
    showMarket(market());
    const usedUp = problem(429, "Too Many Requests", { code: "too_many_trades", detail });
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => reply(429, usedUp, { headers: { "Retry-After": "600" } })),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText("Nothing was bought")).toBeInTheDocument();
    expect(screen.getByText(detail)).toBeInTheDocument();
    expect(screen.getByText("Try again in about 10 minutes.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy YES for 30 credits" })).toBeEnabled();
  });

  it("says so when the offers can take nothing at all", async () => {
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => reply(409, { ...problem(409, "Conflict", { code: "insufficient_liquidity", detail: "No offers" }), maxAmount: 0 })),
    );
    renderApp({ user: traderOidc(), path: PATH });

    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText("The offers cannot take any credits right now. Try again in a moment.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Get a quote for / })).not.toBeInTheDocument();
  });

  it("explains a suspended organization", async () => {
    showMarket(market());
    server.use(
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => reply(403, problem(403, "Forbidden", { code: "tenant_suspended", detail: "The organization is suspended" }))),
    );
    renderApp({ user: traderOidc(), path: PATH });
    const user = await askQuote("YES", "30");
    await user.click(await screen.findByRole("button", { name: "Buy YES for 30 credits" }));
    expect(await screen.findByText(/Your organization is suspended, so nothing can be bought/)).toBeInTheDocument();
  });

  it("reads the market again when trading says it is no longer open", async () => {
    const reads = showMarket(market(), market({ status: "closed", closedAt: "2026-12-12T10:05:00Z", version: 3 }));
    server.use(contractHandler("getQuote", () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open", detail: "The market is closed" }), marketStatus: "closed" })));
    renderApp({ user: traderOidc(), path: PATH });

    await askQuote("NO", "10");
    const notice = await screen.findByText(/Trading has ended/);
    expect(screen.queryByRole("region", { name: "Buy shares" })).not.toBeInTheDocument();
    expect(reads()).toBe(2);
    // The form held the focus; the notice in its place takes it, so it is read out. The focus moves in an effect, which
    // may run a moment after the notice is on the page.
    await waitFor(() => expect(notice).toHaveFocus());
  });

  it("hides the form once trading says the close time has passed, though markets still says open", async () => {
    // Only Date is faked: the page compares the close time with the clock as it renders.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-06-01T11:00:00Z"));
    const reads = showMarket(market({ closeTime: "2030-06-01T12:00:00Z" }));
    server.use(
      contractHandler("getQuote", () =>
        reply(409, { ...problem(409, "Conflict", { code: "market_not_open", detail: "The market is past its close time" }), marketStatus: "open" }),
      ),
    );
    renderApp({ user: traderOidc(), path: PATH });

    await form();
    vi.setSystemTime(new Date("2030-06-01T13:00:00Z"));
    await askQuote("YES", "10");
    expect(await screen.findByText(/^Trading ended at the close time/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Buy shares" })).not.toBeInTheDocument();
    expect(screen.getByText("Trading ended", { selector: "dd" })).toBeInTheDocument();
    expect(reads()).toBe(2);
  });

  it("quotes but does not buy while the organization is suspended", async () => {
    let orders = 0;
    showMarket(market());
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ status: "suspended" })], nextCursor: null, identityPending: false })),
      contractHandler("getQuote", () => reply(200, quote())),
      contractHandler("placeOrder", () => (orders++, reply(201, order()))),
    );
    renderApp({ user: traderOidc(), path: PATH });

    expect(await screen.findByText("No buying while the organization is suspended. Quotes still work.")).toBeInTheDocument();
    await askQuote("YES", "30");
    expect(await screen.findByRole("button", { name: "Buy YES for 30 credits" })).toBeDisabled();
    expect(orders).toBe(0);
  });

  it("works from the keyboard: the focus comes back to the form after the quote and after the buy", async () => {
    showMarket(market());
    server.use(
      contractHandler("getQuote", async () => {
        // The field is off while the quote is on its way, and loses the focus only at the next frame.
        await waitFor(() => expect(document.body).toHaveFocus());
        return reply(200, quote());
      }),
      contractHandler("placeOrder", () => reply(201, order())),
    );
    renderApp({ user: traderOidc(), path: PATH });
    const user = typing();
    const region = within(await form());
    await user.click(region.getByLabelText("Credits to spend"));
    await user.keyboard("30{Enter}");
    const buyButton = await region.findByRole("button", { name: "Buy YES for 30 credits" });
    // Enter left the focus in the field, which was off meanwhile.
    await waitFor(() => expect(region.getByRole("button", { name: "Get a quote" })).toHaveFocus());
    await user.tab();
    expect(buyButton).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await region.findByText(/You bought/)).toHaveAttribute("role", "status");
    await waitFor(() => expect(region.getByRole("button", { name: "Get a quote" })).toHaveFocus());
  });

  it("offers no buying to a tenant admin, who runs the market instead", async () => {
    showMarket(market());
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByRole("region", { name: "Run the market" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Buy shares" })).not.toBeInTheDocument();
  });
});
