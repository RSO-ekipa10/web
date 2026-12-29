import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Market } from "../src/api/markets";
import { BALANCE_RECHECK_PAUSES_MS } from "../src/components/BalanceContext";
import { OPENING_FAST_READS, OPENING_POLL_MS, OPENING_SLOW_POLL_MS } from "../src/pages/markets/MarketPage";
import { useFakeClock } from "./support/clock";
import { API_BASE, contractHandler, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, organization, portfolio, quietHandlers, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const PATH = `/markets/${MARKET_ID}`;
const OTHER_ADMIN = "b1c2d3e4-0000-4000-8000-000000000099";
// Long gone: markets says "open" until it or an admin closes the market, but trading takes no buys any more.
const PAST = "2020-01-01T12:00:00Z";

beforeEach(() => server.use(...quietHandlers()));

const draft = (overrides: Partial<Market> = {}) => market({ status: "draft", version: 1, openedAt: null, ...overrides });
const details = (term: string) => screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent;
const actions = () => screen.findByRole("region", { name: "Run the market" });
// The bar over the details; aria-hidden, since the details say the same in words.
const oddsBar = () => screen.queryByText("Starting price", { selector: ".odds-caption" });

/** GET /v1/markets/{id} answering these, one per read, the last one again and again. */
function marketReads(...answers: (Market | (() => Response))[]) {
  let reads = 0;
  server.use(
    contractHandler("getMarket", () => {
      const answer = answers[Math.min(reads++, answers.length - 1)]!;
      return typeof answer === "function" ? answer() : reply(200, answer);
    }),
  );
  return () => reads;
}

describe("the market page", () => {
  it("shows the market's question, status, close time, starting prices and funding", async () => {
    marketReads(market({ description: "Decided by the ECB's press release." }));
    renderApp({ user: traderOidc(), path: PATH });

    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
    expect(screen.getByText("Decided by the ECB's press release.")).toBeInTheDocument();
    expect(details("Status")).toBe("Open");
    expect(details("Starting price")).toBe("YES 0.50, NO 0.50");
    expect(details("Funding")).toBe("1,000 credits");
    expect(screen.getByRole("link", { name: "All markets" })).toHaveAttribute("href", "/markets");
    expect(screen.queryByRole("region", { name: "Run the market" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Closes in /)).toBeInTheDocument();
    // The bar shows the price of the moment instead.
    expect(oddsBar()).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Buy shares" })).toBeInTheDocument();
  });

  it("tells a tenant admin why an open market has no buy form", async () => {
    marketReads(market());
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText("Tenant admins run the organization's markets and do not trade in them.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Buy shares" })).not.toBeInTheDocument();
  });

  it.each([
    ["closed", market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }), "Trading has ended. Once the market is resolved, each winning share pays one credit into your balance"],
    [
      "resolved",
      market({ status: "resolved", outcome: "NO", closedAt: "2027-03-31T12:00:00Z", resolvedAt: "2027-04-01T09:00:00Z", version: 4 }),
      "Trading has ended. Each NO share pays one credit into your balance",
    ],
    [
      "cancelled",
      market({ status: "resolved", outcome: "INVALID", closedAt: "2027-03-31T12:00:00Z", resolvedAt: "2027-04-01T09:00:00Z", version: 4 }),
      "Trading has ended. The question could not be answered, so no side won, and what you paid for shares, less what you got for those you sold, comes back into your balance. If sales at a profit left the market with too little for that, every refund is cut by the same share.",
    ],
  ])("tells a trader where the payout of a %s market goes", async (_status, ended, text) => {
    marketReads(ended);
    renderApp({ user: traderOidc(), path: PATH });
    const notice = await screen.findByText(new RegExp(`^${text}`));
    expect(within(notice).getByRole("link", { name: "your portfolio" })).toHaveAttribute("href", "/portfolio");
    expect(screen.queryByRole("heading", { name: "Buy shares" })).not.toBeInTheDocument();
  });

  it("names the outcome and the dates of a resolved market", async () => {
    marketReads(market({ status: "resolved", outcome: "YES", closedAt: "2027-03-31T12:00:00Z", resolvedAt: "2027-04-01T09:00:00Z", version: 4 }));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText("Resolved: YES")).toBeInTheDocument();
    expect(screen.getByText("Closed", { selector: "dt" })).toBeInTheDocument();
    expect(screen.getByText("Resolved", { selector: "dt" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Run the market" })).not.toBeInTheDocument();
    // The starting price bar would read as odds still in play.
    expect(oddsBar()).not.toBeInTheDocument();
    expect(details("Starting price")).toBe("YES 0.50, NO 0.50");
  });

  it("shows no starting price bar over a closed market either", async () => {
    marketReads(market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }));
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByText("Closed", { selector: "dd" })).toBeInTheDocument();
    expect(oddsBar()).not.toBeInTheDocument();
  });

  it("tells a trader that a draft is not there yet", async () => {
    marketReads(() => reply(404, problem(404, "Not Found", { code: "not_found", detail: "No such market" })));
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByRole("heading", { level: 1, name: "Market not found" })).toBeInTheDocument();
  });

  it("takes a malformed link for a market that is not there, without asking markets", async () => {
    const reads = marketReads(market());
    renderApp({ user: traderOidc(), path: "/markets/not-a-uuid" });
    expect(await screen.findByRole("heading", { level: 1, name: "Market not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All markets" })).toHaveAttribute("href", "/markets");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(reads()).toBe(0);
  });

  it("takes an id that markets refuses as malformed for a market that is not there", async () => {
    marketReads(() => reply(400, problem(400, "Bad Request", { code: "validation_failed", detail: "The request is invalid", errors: [{ field: "id", message: "must match format \"uuid\"" }] })));
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByRole("heading", { level: 1, name: "Market not found" })).toBeInTheDocument();
    expect(screen.queryByText(/must match format/)).not.toBeInTheDocument();
  });

  it("offers to read it again when it cannot be read", async () => {
    marketReads(() => unavailable("database_unavailable"), market());
    renderApp({ user: traderOidc(), path: PATH });
    expect(await screen.findByText("Could not load the market")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
  });
});

describe("an open market past its close time", () => {
  it("shows a trader that trading ended, and no buy form", async () => {
    marketReads(market({ closeTime: PAST }));
    renderApp({ user: traderOidc(), path: PATH });

    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
    expect(details("Status")).toBe("Trading ended");
    expect(screen.getByText("Trading ended", { selector: "dd" })).toHaveClass("pill", "pill-ended");
    expect(screen.getByText(/^Trading ended .+ ago$/)).toBeInTheDocument();
    expect(screen.queryByText(/^Closes /)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Buy shares" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Trading ended at the close time, so nothing more can be bought or sold\. The market closes by itself and a tenant admin resolves it next/)).toBeInTheDocument();
  });

  it("tells a tenant admin that it closes by itself, and still offers to close it", async () => {
    marketReads(market({ closeTime: PAST }));
    renderApp({ user: tenantAdminOidc(), path: PATH });

    const region = await actions();
    expect(within(region).getByText("The close time has passed, so nobody can trade any more. The market closes by itself in a moment, or close it now; then resolve it.")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Close trading" })).toBeInTheDocument();
    expect(details("Status")).toBe("Trading ended");
    expect(screen.queryByText(/do not trade in them/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Trading ended at the close time/)).not.toBeInTheDocument();
  });

  it("gives the hint only while the market is open", async () => {
    marketReads(market({ closeTime: PAST, status: "closed", closedAt: "2020-01-01T12:05:00Z", version: 3 }));
    renderApp({ user: tenantAdminOidc(), path: PATH });

    expect(within(await actions()).getByRole("button", { name: "Resolve as YES" })).toBeInTheDocument();
    expect(details("Status")).toBe("Closed");
    expect(screen.queryByText(/The close time has passed/)).not.toBeInTheDocument();
  });
});

describe("running a market", () => {
  it("opens the creator's draft after asking, and tells the header to read the balance again", async () => {
    let opened = 0;
    let portfolioReads = 0;
    marketReads(draft());
    server.use(
      contractHandler("openMarket", () => (opened++, reply(200, market()))),
      contractHandler("getPortfolio", () => (portfolioReads++, reply(200, portfolio()))),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
    const confirm = screen.getByRole("group", { name: "Confirm" });
    expect(confirm).toHaveTextContent("Opening takes 1,000 credits from your balance");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(opened).toBe(0);

    const before = portfolioReads;
    await user.click(screen.getByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText("Open", { selector: "dd" })).toBeInTheDocument();
    expect(opened).toBe(1);
    await vi.waitFor(() => expect(portfolioReads).toBeGreaterThan(before));
    expect(screen.getByRole("button", { name: "Close trading" })).toBeInTheDocument();
  });

  it("leaves another admin's draft to its creator", async () => {
    marketReads(draft({ createdBy: OTHER_ADMIN }));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText(/Only the tenant admin who made this draft can open it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open the market" })).not.toBeInTheDocument();
  });

  it("offers no opening of a draft whose close time has passed", async () => {
    marketReads(draft({ closeTime: PAST }));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const region = await actions();
    expect(within(region).getByText(/The close time of this draft has passed, so it can no longer be opened\./)).toBeInTheDocument();
    expect(within(region).getByRole("link", { name: "markets" })).toHaveAttribute("href", "/markets");
    expect(screen.queryByRole("button", { name: "Open the market" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Was to close /)).toBeInTheDocument();
  });

  it("explains a draft whose close time came while the page was open", async () => {
    marketReads(draft());
    const refusal = problem(400, "Bad Request", {
      code: "validation_failed",
      detail: "Some fields of the request are not acceptable",
      errors: [{ field: "closeTime", message: "The closeTime of this market has passed, so it can no longer be opened" }],
    });
    server.use(contractHandler("openMarket", () => reply(400, refusal)));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));

    expect(await screen.findByText("The market was not opened")).toBeInTheDocument();
    expect(screen.getByText(/The closeTime of this market has passed, so it can no longer be opened/)).toBeInTheDocument();
    expect(screen.getByText("Nothing was taken from your balance.")).toBeInTheDocument();
  });

  it("asks nobody to open a draft again whose funding was refused after its close time", async () => {
    useFakeClock();
    const soon = new Date(Date.now() + 60_000).toISOString();
    marketReads(market({ status: "opening", openedAt: null, closeTime: soon }), draft({ version: 3, closeTime: PAST }));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText(/Trading is taking the funding/)).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));

    expect(await screen.findByText(/^Trading did not take the funding/)).toBeInTheDocument();
    expect(screen.getByText(/The close time of this draft has passed/)).toBeInTheDocument();
    expect(screen.queryByText(/open it again/)).not.toBeInTheDocument();
  });

  it("follows an opening whose funding is still under way until the market is open", async () => {
    useFakeClock();
    const reads = marketReads(draft(), market({ status: "opening" }), market());
    server.use(contractHandler("openMarket", () => reply(202, market({ status: "opening" }))));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText(/Trading is taking the funding/)).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    expect(await screen.findByRole("button", { name: "Close trading" })).toBeInTheDocument();
    expect(reads()).toBe(3);
  });

  it("says so when trading refuses the funding after all, until the market is opened again", async () => {
    useFakeClock();
    const opening = market({ status: "opening", openedAt: null });
    marketReads(draft(), opening, draft({ version: 3 }));
    server.use(contractHandler("openMarket", () => reply(202, opening)));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    const open = async () => {
      await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
      await user.click(screen.getByRole("button", { name: "Open it" }));
    };

    await open();
    expect(await screen.findByText(/Trading is taking the funding/)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    const said = /Trading did not take the funding, so the market is a draft again and nothing was taken from the balance\. .* at least 1,000 credits/;
    expect(await screen.findByText(said)).toHaveAttribute("role", "status");

    server.use(contractHandler("openMarket", () => reply(202, market({ status: "opening", openedAt: null, version: 4 }))));
    await open();
    await waitFor(() => expect(screen.queryByText(said)).not.toBeInTheDocument());
  });

  it("does not go back to an older state when a slow read ends after an action", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    let closings = 0;
    server.use(
      contractHandler("getMarket", async () => {
        reads += 1;
        if (reads === 2) await held;
        return reply(200, market());
      }),
      http.post(`*/v1/markets/${MARKET_ID}/close`, () =>
        ++closings === 1 ? new HttpResponse(null, { status: 504 }) : HttpResponse.json(market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 })),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    const close = async () => {
      await user.click(within(await actions()).getByRole("button", { name: "Close trading" }));
      await user.click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: /close/i }));
    };

    await close();
    await waitFor(() => expect(reads).toBe(2));
    await close();
    await waitFor(() => expect(details("Status")).toBe("Closed"));
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(details("Status")).toBe("Closed");
    expect(screen.queryByRole("button", { name: "Close trading" })).not.toBeInTheDocument();
  });

  it("keeps checking an opening that takes long, more slowly after the first minute, also after a failed read", async () => {
    useFakeClock();
    let failNext = false;
    const reads = marketReads(() => {
      if (!failNext) return reply(200, market({ status: "opening" }));
      failNext = false;
      return unavailable("database_unavailable");
    });
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText(/This page checks again by itself/)).toBeInTheDocument();

    for (let read = 1; read <= OPENING_FAST_READS; read += 1) {
      await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
      await vi.waitFor(() => expect(reads()).toBe(read + 1));
    }
    // From now on a read every OPENING_SLOW_POLL_MS: none after the short pause, one after the long one.
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    expect(reads()).toBe(OPENING_FAST_READS + 1);
    failNext = true;
    await act(() => vi.advanceTimersByTimeAsync(OPENING_SLOW_POLL_MS));
    expect(await screen.findByText("Could not read the market again")).toBeInTheDocument();
    expect(reads()).toBe(OPENING_FAST_READS + 2);

    await act(() => vi.advanceTimersByTimeAsync(OPENING_SLOW_POLL_MS));
    await vi.waitFor(() => expect(reads()).toBe(OPENING_FAST_READS + 3));
    expect(screen.queryByText("Could not read the market again")).not.toBeInTheDocument();
    expect(screen.getByText(/This page checks again by itself/)).toBeInTheDocument();
  });

  it.each([502, 504])("follows an opening through the gateway's own %i", async (status) => {
    useFakeClock();
    let reads = 0;
    // Plain msw: the gateway's answers are in no contract.
    server.use(
      http.get(`${API_BASE}/v1/markets/${MARKET_ID}`, () => {
        reads += 1;
        return reads === 2 ? new HttpResponse("Bad Gateway", { status }) : reply(200, reads === 1 ? market({ status: "opening" }) : market());
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByText(/Trading is taking the funding/)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    expect(await screen.findByText("Could not read the market again")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(OPENING_POLL_MS));
    expect(await screen.findByRole("button", { name: "Close trading" })).toBeInTheDocument();
    expect(screen.queryByText("Could not read the market again")).not.toBeInTheDocument();
  });

  it("explains a draft its creator cannot fund, and shows it as a draft again", async () => {
    const reads = marketReads(draft());
    server.use(
      contractHandler("openMarket", () => reply(409, problem(409, "Conflict", { code: "insufficient_credits", detail: "The creator does not have enough credits" }))),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));

    expect(await screen.findByText("The market was not opened")).toBeInTheDocument();
    expect(screen.getByText(/Your balance cannot fund this market/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Deposit credits" })).toHaveAttribute("href", "/wallet");
    await vi.waitFor(() => expect(reads()).toBe(2));
  });

  it("closes an open market and then resolves it as the admin chooses", async () => {
    const outcomes: unknown[] = [];
    marketReads(market());
    server.use(
      contractHandler("closeMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }))),
      contractHandler("resolveMarket", ({ body }) => {
        outcomes.push(body);
        return reply(200, market({ status: "resolved", outcome: "NO", closedAt: "2027-03-31T12:00:00Z", resolvedAt: "2027-04-01T09:00:00Z", version: 4 }));
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Close trading" }));
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent("Nobody can trade after closing.");
    await user.click(screen.getByRole("button", { name: "Close it" }));
    expect(await screen.findByText("Closed", { selector: "dd" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Resolve as NO" }));
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent("Every NO share pays one credit");
    await user.click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Resolve as NO" }));

    expect(await screen.findByText("Resolved: NO")).toBeInTheDocument();
    expect(outcomes).toEqual([{ outcome: "NO" }]);
    expect(screen.queryByRole("region", { name: "Run the market" })).not.toBeInTheDocument();
    // The section went with the button; the keyboard goes on from the market's name.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("cancels a market whose question cannot be answered, after saying who gets what back", async () => {
    const outcomes: unknown[] = [];
    const closed = market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 });
    marketReads(closed);
    server.use(
      contractHandler("resolveMarket", ({ body }) => {
        outcomes.push(body);
        return reply(200, { ...closed, status: "resolved", outcome: "INVALID", resolvedAt: "2027-04-01T09:00:00Z", version: 4 });
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Resolve as INVALID" }));
    const confirm = screen.getByRole("group", { name: "Confirm" });
    expect(confirm).toHaveTextContent("each trader gets back what they paid for shares, less what they got for those they sold, and what is left goes to the market's creator");
    expect(confirm).not.toHaveTextContent("pays one credit");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Resolve as INVALID" })).toHaveFocus();
    expect(outcomes).toEqual([]);

    await user.keyboard("{Enter}");
    await user.click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Resolve as INVALID" }));
    expect(await screen.findByText("Resolved: INVALID")).toBeInTheDocument();
    expect(outcomes).toEqual([{ outcome: "INVALID" }]);
  });

  it("moves the focus into the question, back to its button on Cancel or Escape, and to the heading once the market moved on", async () => {
    marketReads(market());
    server.use(contractHandler("closeMarket", () => reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }))));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    const close = within(await actions()).getByRole("button", { name: "Close trading" });

    await user.click(close);
    expect(screen.getByRole("button", { name: "Close it" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const again = screen.getByRole("button", { name: "Close trading" });
    expect(again).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("group", { name: "Confirm" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Confirm" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close trading" })).toHaveFocus();

    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Closed", { selector: "dd" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Run the market" })).toHaveFocus());
  });

  it("reads the balance after a resolution until trading has paid out, then stops", async () => {
    useFakeClock();
    const closed = market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 });
    let readsSinceResolved: number | null = null;
    marketReads(closed);
    server.use(
      contractHandler("resolveMarket", () => {
        readsSinceResolved = 0;
        return reply(200, market({ status: "resolved", outcome: "YES", closedAt: "2027-03-31T12:00:00Z", resolvedAt: "2027-04-01T09:00:00Z", version: 4 }));
      }),
      contractHandler("getPortfolio", () => {
        if (readsSinceResolved !== null) readsSinceResolved += 1;
        // Trading settles from the MarketResolved event, after markets has answered.
        return reply(200, portfolio({ balanceMicro: readsSinceResolved !== null && readsSinceResolved >= 2 ? 918_225_347 : 900_000_000 }));
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });
    expect(await screen.findByRole("link", { name: "Balance: 900.00 credits" })).toBeInTheDocument();
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Resolve as YES" }));
    await user.click(within(screen.getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Resolve as YES" }));
    expect(await screen.findByText("Resolved: YES")).toBeInTheDocument();
    await vi.waitFor(() => expect(readsSinceResolved).toBe(1));
    expect(screen.getByRole("link", { name: "Balance: 900.00 credits" })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(BALANCE_RECHECK_PAUSES_MS[0] ?? 0));
    expect(await screen.findByRole("link", { name: "Balance: 918.22 credits" })).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(readsSinceResolved).toBe(2);
  });

  it.each([
    ["invalid_state", 409, "The market changed meanwhile; the page now shows where it stands."],
    ["tenant_suspended", 403, "Your organization is suspended: its markets can be read but not changed until the platform operator reactivates it."],
  ])("explains a refusal with %s", async (code, status, advice) => {
    marketReads(market(), market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }));
    server.use(contractHandler("closeMarket", () => reply(status, problem(status, "Refused", { code, detail: "Refused" }))));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await user.click(within(await actions()).getByRole("button", { name: "Close trading" }));
    await user.click(screen.getByRole("button", { name: "Close it" }));
    expect(await screen.findByText("The market was not closed")).toBeInTheDocument();
    expect(screen.getByText(advice)).toBeInTheDocument();
  });

  it.each([
    ["openMarket", draft(), ["Open the market", "Open it"], /^Only the tenant admin who made the draft can open it\. If that is you, refresh your session/],
    ["closeMarket", market(), ["Close trading", "Close it"], /^Any tenant admin of the organization can close a market, and nobody else\./],
    ["resolveMarket", market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }), ["Resolve as NO", "Resolve as NO"], /^Any tenant admin of the organization can resolve a market, and nobody else\./],
  ])("names the rule of the action that a 403 refused: %s", async (operation, shown, presses, rule) => {
    marketReads(shown);
    server.use(contractHandler(operation, () => reply(403, problem(403, "Forbidden", { code: "forbidden", detail: "The tenant-admin role is required" }))));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();

    await actions();
    for (const name of presses) await user.click(screen.getByRole("button", { name }));
    const link = await screen.findByRole("link", { name: "profile" });
    expect(link).toHaveAttribute("href", "/profile");
    expect(link.closest("p")).toHaveTextContent(rule);
  });

  it("offers no change while the organization is suspended, and says why", async () => {
    let closed = 0;
    marketReads(market());
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })),
      contractHandler("closeMarket", () => (closed++, reply(200, market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 })))),
    );
    renderApp({ user: tenantAdminOidc(), path: PATH });

    const region = await actions();
    expect(await within(region).findByText("No changes to the market while the organization is suspended.")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Close trading" })).toBeDisabled();
    expect(closed).toBe(0);
  });

  it.each([
    ["opening a draft", draft(), ["Open the market"]],
    ["resolving a closed market", market({ status: "closed", closedAt: "2027-03-31T12:00:00Z", version: 3 }), ["Resolve as YES", "Resolve as NO", "Resolve as INVALID"]],
  ])("disables %s too while the organization is suspended", async (_case, shown, names) => {
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })));
    marketReads(shown);
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const region = await actions();
    await within(region).findByText("No changes to the market while the organization is suspended.");
    for (const name of names) expect(within(region).getByRole("button", { name })).toBeDisabled();
  });

  it("leaves the note out where a suspended organization's admin has nothing to press", async () => {
    server.use(contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })));
    marketReads(draft({ createdBy: OTHER_ADMIN }));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const region = await actions();
    expect(within(region).getByText(/Only the tenant admin who made this draft can open it/)).toBeInTheDocument();
    await screen.findByText("This organization is suspended");
    expect(within(region).queryByText(/No changes to the market/)).not.toBeInTheDocument();
  });

  it("explains a funding that trading refused", async () => {
    marketReads(draft());
    server.use(contractHandler("openMarket", () => reply(502, problem(502, "Bad Gateway", { code: "funding_rejected", detail: "Trading rejected the funding" }))));
    renderApp({ user: tenantAdminOidc(), path: PATH });
    const user = typing();
    await user.click(within(await actions()).getByRole("button", { name: "Open the market" }));
    await user.click(screen.getByRole("button", { name: "Open it" }));
    expect(await screen.findByText("Trading refused the funding and took nothing; the market is a draft again.")).toBeInTheDocument();
  });
});
