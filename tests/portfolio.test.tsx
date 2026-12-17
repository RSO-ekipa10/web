import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { contractHandler, reply, unavailable } from "./support/contract";
import { portfolio, quietHandlers, tenantAdminOidc, traderOidc } from "./support/fixtures";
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
