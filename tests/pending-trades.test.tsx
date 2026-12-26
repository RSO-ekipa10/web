import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { NavigateFunction } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEY_LIFETIME_MS } from "../src/lib/use-idempotency-key";
import { API_BASE, contractHandler, problem, reply } from "./support/contract";
import { createFakeOidc, oidcUser } from "./support/fake-oidc";
import { market, MARKET_ID, order, OTHER_TENANT_ID, portfolio, quietHandlers, quote, TENANT_ID, traderOidc, USER_ID } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const OTHER_MARKET_ID = "01a26b00-0000-7000-8000-0000000000ff";
const storageName = (form: "buy" | "sell") => `chance.pending-key.${USER_ID}.${TENANT_ID}.${form}:${MARKET_ID}`;
const typing = () => userEvent.setup({ delay: null });
const BUY = "Buy shares";
const SELL = "Sell shares";
const AGAIN = "Send the same order again";
const NOT_KNOWN = "It is not known yet whether you bought YES for 30 credits";

const lost = () => HttpResponse.error();
const never = () => new Promise<Response>(() => undefined);
const position = { marketId: MARKET_ID, yesMicro: 20_000_000, noMicro: 0, question: null, status: "open" as const, closeTime: null };
const saleQuote = { marketId: MARKET_ID, side: "YES", sharesMicro: 20_000_000, proceedsMicro: 6_800_000, averagePriceMicro: 340_000, costMicro: 13_200_000, fills: [{ priceMicro: 660_000, sharesMicro: 20_000_000, costMicro: 13_200_000 }], tradeSequence: 2 };
const sale = { ...saleQuote, tradeId: "01a26b00-0000-7000-8000-00000000b002", tradeSequence: 3, executedAt: "2026-12-12T10:00:01Z", balanceMicro: 106_800_000, position: { marketId: MARKET_ID, yesMicro: 0, noMicro: 0 } };

/** Mocks a POST with these answers, one per request; returns what was sent. An answer that never comes is in no contract. */
function answers(path: string, ...given: (() => Response | Promise<Response>)[]) {
  const sent: { key: string | null; body: unknown }[] = [];
  server.use(
    http.post(`${API_BASE}${path}`, async ({ request }) => {
      sent.push({ key: request.headers.get("Idempotency-Key"), body: await request.json() });
      return given[sent.length - 1]!();
    }),
  );
  return sent;
}

/** Opens a market's page as a reload does: nothing but the tab's storage is left of the page before. */
async function load(id = MARKET_ID) {
  cleanup();
  renderApp({ user: traderOidc(), path: `/markets/${id}` });
  await screen.findByRole("heading", { level: 1, name: market().question });
}

const region = async (name: string) => within(await screen.findByRole("region", { name }));

async function buy() {
  const user = typing();
  const form = await region(BUY);
  await user.type(form.getByLabelText("Credits to spend"), "30");
  await user.click(form.getByRole("button", { name: "Get a quote" }));
  await user.click(await form.findByRole("button", { name: "Buy YES for 30 credits" }));
  return form;
}

const closeMarket = () => server.use(contractHandler("getMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }))));

beforeEach(() =>
  server.use(
    contractHandler("getMarket", ({ request }) => reply(200, market({ id: new URL(request.url).pathname.split("/").pop()! }))),
    contractHandler("getQuote", () => reply(200, quote())),
    contractHandler("getSaleQuote", () => reply(200, { ...saleQuote, quotedAt: "2026-12-12T10:00:00Z" })),
    contractHandler("getPortfolio", () => reply(200, portfolio({ positions: [position] }))),
    ...quietHandlers(),
  ),
);

afterEach(() => vi.useRealTimers());

describe("an order after a reload", () => {
  it.each([
    ["its answer was lost", lost],
    ["it was still on its way", never],
  ])("is offered as it was sent when %s, and goes again under its key", async (_case, first) => {
    const sent = answers("/v1/trading/orders", first, () => reply(200, order()));
    await load();
    await buy();
    await waitFor(() => expect(sent).toHaveLength(1));
    await load();

    const form = await region(BUY);
    expect(form.getByText(NOT_KNOWN)).toBeInTheDocument();
    expect(form.getByRole("alert")).toHaveTextContent("at an average price of at most 0.6189");
    expect(screen.queryByText("Nothing was bought")).not.toBeInTheDocument();
    await typing().click(form.getByRole("button", { name: AGAIN }));
    expect(await form.findByText(/^The first try had gone through, and nothing was bought twice/)).toBeInTheDocument();
    expect(sent[0]?.body).toEqual({ marketId: MARKET_ID, side: "YES", amount: 30, maxAveragePriceMicro: 618_999 });
    expect(sent[1]).toEqual(sent[0]);

    await load();
    expect((await region(BUY)).queryByText(NOT_KNOWN)).not.toBeInTheDocument();
  });

  it("is offered as well when the trader comes back from another page", async () => {
    const sent = answers("/v1/trading/orders", lost, () => reply(200, order()));
    let navigate: NavigateFunction = () => undefined;
    renderApp({ user: traderOidc(), path: `/markets/${MARKET_ID}`, onNavigate: (value) => (navigate = value) });
    await (await buy()).findByText(NOT_KNOWN);
    await act(async () => navigate("/profile"));
    expect(screen.queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    await act(async () => navigate(`/markets/${MARKET_ID}`));
    const form = await region(BUY);
    await typing().click(await form.findByRole("button", { name: AGAIN }));
    await form.findByText(/^The first try had gone through/);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("is offered in its own market only", async () => {
    answers("/v1/trading/orders", lost);
    await load();
    await (await buy()).findByText(NOT_KNOWN);
    await load(OTHER_MARKET_ID);
    expect((await region(BUY)).queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    await load();
    expect((await region(BUY)).getByText(NOT_KNOWN)).toBeInTheDocument();
  });

  it.each([
    ["another user", { sub: "someone-else", organization: [TENANT_ID] }],
    ["another organization", { sub: USER_ID, organization: [OTHER_TENANT_ID] }],
  ])("goes from the open page when the session becomes one of %s", async (_case, next) => {
    answers("/v1/trading/orders", lost);
    const oidc = createFakeOidc(traderOidc());
    renderApp({ oidc, path: `/markets/${MARKET_ID}` });
    await (await buy()).findByText(NOT_KNOWN);
    act(() => oidc.emit.loaded(oidcUser({ ...next, roles: ["trader"] })));
    expect((await region(BUY)).queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    act(() => oidc.emit.loaded(traderOidc()));
    expect((await region(BUY)).getByText(NOT_KNOWN)).toBeInTheDocument();
  });

  it("stays apart from an equal one bought after it was forgotten, also when its own answer comes late", async () => {
    let answerFirst: (response: Response) => void = () => undefined;
    const sent = answers("/v1/trading/orders", () => new Promise<Response>((resolve) => (answerFirst = resolve)), lost, () => reply(200, order()));
    let navigate: NavigateFunction = () => undefined;
    renderApp({ user: traderOidc(), path: `/markets/${MARKET_ID}`, onNavigate: (value) => (navigate = value) });
    await buy();
    await waitFor(() => expect(sent).toHaveLength(1));
    await act(async () => navigate("/profile"));
    await act(async () => navigate(`/markets/${MARKET_ID}`));
    await typing().click(await (await region(BUY)).findByRole("button", { name: "Forget this order" }));
    await (await buy()).findByText(NOT_KNOWN);
    const kept = sessionStorage.getItem(storageName("buy"));
    await act(async () => {
      answerFirst(reply(201, order()));
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(sessionStorage.getItem(storageName("buy"))).toBe(kept);

    await load();
    const form = await region(BUY);
    await typing().click(form.getByRole("button", { name: AGAIN }));
    await form.findByText(/^The first try had gone through/);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    expect(sent[2]).toEqual(sent[1]);
  });

  it("is not offered when it was refused for the moment, since nothing was bought", async () => {
    answers("/v1/trading/orders", () => new Response(null, { status: 429 }));
    await load();
    await (await buy()).findByText("Nothing was bought");
    await load();
    expect((await region(BUY)).queryByText(NOT_KNOWN)).not.toBeInTheDocument();
  });

  it("is dropped for good on request, and the same order is then a new one", async () => {
    const sent = answers("/v1/trading/orders", lost, () => reply(201, order()));
    await load();
    await (await buy()).findByText(NOT_KNOWN);
    await load();
    const form = await region(BUY);
    await typing().click(form.getByRole("button", { name: "Forget this order" }));
    expect(form.queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    expect(form.getByRole("heading", { name: BUY })).toHaveFocus();

    await load();
    expect((await region(BUY)).queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    await (await buy()).findByText(/^You bought/);
    expect(sent[1]?.body).toEqual(sent[0]?.body);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it("is not sent under a new key once its own is a day old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const sent = answers("/v1/trading/orders", lost);
    await load();
    await (await buy()).findByText(NOT_KNOWN);
    await load();
    const form = await region(BUY);
    vi.setSystemTime(Date.now() + KEY_LIFETIME_MS);
    await typing().click(form.getByRole("button", { name: AGAIN }));
    expect(await form.findByText(/^Nothing was sent\. The earlier order/)).toHaveTextContent("See in your portfolio whether it went through.");
    expect(form.queryByText(NOT_KNOWN)).not.toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });
});

describe("after a reload that finds the market closed", () => {
  async function reloadClosed() {
    await load();
    await (await buy()).findByText(NOT_KNOWN);
    closeMarket();
    await load();
    return region(BUY);
  }

  it("an order is still offered, without the forms, and can be sent again", async () => {
    const sent = answers("/v1/trading/orders", lost, () => reply(409, { ...problem(409, "Conflict", { code: "market_not_open" }), marketStatus: "closed" }));
    const form = await reloadClosed();
    expect(screen.getByText(/^Trading has ended\./)).toBeInTheDocument();
    expect(form.getByText(NOT_KNOWN)).toBeInTheDocument();
    expect(form.queryByLabelText("Credits to spend")).not.toBeInTheDocument();
    await typing().click(form.getByRole("button", { name: AGAIN }));
    expect(await form.findByText("Nothing was bought")).toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
  });

  it("the panel goes with the order that is forgotten, and the notice takes the focus", async () => {
    answers("/v1/trading/orders", lost);
    const form = await reloadClosed();
    await typing().click(form.getByRole("button", { name: "Forget this order" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: BUY })).not.toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "What you hold" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Trading has ended\./)).toHaveFocus();
  });

  it.each([
    ["another side", "MAYBE:30:618999"],
    ["no limit", "YES:30"],
    ["too many credits", "YES:1000001:618999"],
    ["a price no share has", "YES:30:1000000"],
    ["markup", "<b>YES</b>:30:618999"],
  ])("nothing is offered from storage with %s", async (_case, signature) => {
    sessionStorage.setItem(storageName("buy"), JSON.stringify([{ signature, key: MARKET_ID, open: true, at: Date.now() }]));
    closeMarket();
    await load();
    expect(screen.queryByRole("region", { name: "What you hold" })).not.toBeInTheDocument();
    expect(screen.queryByText(/It is not known yet/)).not.toBeInTheDocument();
  });
});

describe("a sale after a reload", () => {
  const SOLD = "It is not known yet whether you sold 20 YES shares";

  async function sellAndReload() {
    await load();
    const user = typing();
    const form = await region(SELL);
    await user.click(await form.findByRole("button", { name: "All YES shares" }));
    await user.click(form.getByRole("button", { name: "Get a sale quote" }));
    await user.click(await form.findByRole("button", { name: "Sell 20.00 YES shares" }));
    await form.findByText(SOLD);
    // It had gone through.
    server.use(contractHandler("getPortfolio", () => reply(200, portfolio())));
  }

  it("is offered as it was sent, also once the shares are gone, and goes again under its key", async () => {
    const sent = answers("/v1/trading/sales", lost, () => reply(200, sale));
    await sellAndReload();
    await load();
    const form = await region(SELL);
    expect(form.getByText(SOLD)).toBeInTheDocument();
    expect(form.getByRole("alert")).toHaveTextContent("for at least 6.73 credits");
    await typing().click(form.getByRole("button", { name: "Send the same sale again" }));
    expect(await form.findByText(/^The first try had gone through, and nothing was sold twice/)).toBeInTheDocument();
    expect(sent[0]?.body).toEqual({ marketId: MARKET_ID, side: "YES", sharesMicro: 20_000_000, minProceedsMicro: 6_732_000 });
    expect(sent[1]).toEqual(sent[0]);
  });

  it("can be forgotten, which leaves the form of a trader without shares", async () => {
    answers("/v1/trading/sales", lost);
    await sellAndReload();
    await load();
    const form = await region(SELL);
    await typing().click(form.getByRole("button", { name: "Forget this sale" }));
    expect(form.getByText("You hold no shares in this market.")).toBeInTheDocument();
    expect(form.getByRole("heading", { name: SELL })).toHaveFocus();
    expect(sessionStorage.getItem(storageName("sell"))).toBeNull();
  });

  it("is offered when the market has closed, and is not sent under a new key a day later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const sent = answers("/v1/trading/sales", lost);
    await sellAndReload();
    closeMarket();
    await load();
    const form = await region(SELL);
    expect(screen.queryByRole("region", { name: BUY })).not.toBeInTheDocument();
    vi.setSystemTime(Date.now() + KEY_LIFETIME_MS);
    await typing().click(form.getByRole("button", { name: "Send the same sale again" }));
    expect(await form.findByText(/^Nothing was sent\. The earlier sale/)).toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });
});
