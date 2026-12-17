import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PENDING_DEPOSIT_KEY } from "../src/api/payments";
import { BALANCE_RECHECK_PAUSES_MS } from "../src/components/BalanceContext";
import { formatCreditsLikeBalance, formatMicro, formatMicroCredits } from "../src/lib/format";
import { DEPOSIT_POLL_MS } from "../src/pages/wallet/DepositReturnPage";
import { useFakeClock } from "./support/clock";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import { deposit, platformAdminOidc, portfolio, quietHandlers, traderOidc, withdrawal } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const credits = (amount: number) => portfolio({ balanceMicro: amount * 1_000_000, withdrawableCredits: amount });
/** The value of a stat tile on the page; the balance and what may be withdrawn can read the same. */
const stat = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

beforeEach(() => server.use(...quietHandlers()));

describe("balance in the header", () => {
  it("shows a trader's balance, links to the portfolio and reads it again after moving on", async () => {
    let reads = 0;
    server.use(contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: (++reads === 1 ? 700 : 650) * 1_000_000, withdrawableCredits: 650 }))));
    renderApp({ user: traderOidc(), path: "/profile" });

    const badge = await screen.findByRole("link", { name: "Balance: 700.00 credits" });
    await typing().click(badge);
    expect(await screen.findByRole("heading", { name: "Portfolio" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Balance: 650.00 credits" })).toBeInTheDocument();
  });

  it("asks for the balance alone, without the lists of the portfolio page", async () => {
    const limits: (string | null)[] = [];
    server.use(
      contractHandler("getPortfolio", ({ query }) => {
        limits.push(query.get("limit"));
        return reply(200, credits(5));
      }),
    );
    renderApp({ user: traderOidc(), path: "/profile" });
    await screen.findByRole("link", { name: "Balance: 5.00 credits" });
    expect(limits).toEqual(["1"]);
  });

  it("shows two decimals, rounded down so it never shows more than is held", async () => {
    server.use(contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: 9_840_339_999, withdrawableCredits: 9_840 }))));
    renderApp({ user: traderOidc(), path: "/profile" });
    expect(await screen.findByRole("link", { name: "Balance: 9,840.33 credits" })).toBeInTheDocument();
  });

  it("reads the balance again once a returning deposit is confirmed", async () => {
    useFakeClock();
    sessionStorage.setItem(PENDING_DEPOSIT_KEY, deposit().id);
    let reads = 0;
    let paid = false;
    server.use(
      contractHandler("getDeposit", () => {
        paid = ++reads > 1;
        return reply(200, paid ? deposit({ status: "succeeded", completedAt: "2026-12-09T10:05:00Z" }) : deposit());
      }),
      contractHandler("getPortfolio", () => reply(200, credits(paid ? 1250 : 0))),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    expect(await screen.findByRole("link", { name: "Balance: 0.00 credits" })).toBeInTheDocument();
    await advance(DEPOSIT_POLL_MS);
    expect(await screen.findByText(/Deposit complete/)).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Balance: 1,250.00 credits" })).toBeInTheDocument();
  });

  it("keeps reading after a confirmed deposit until trading has credited it, then stops", async () => {
    useFakeClock();
    sessionStorage.setItem(PENDING_DEPOSIT_KEY, deposit().id);
    let depositReads = 0;
    let readsSincePaid: number | null = null;
    server.use(
      contractHandler("getDeposit", () => {
        if (++depositReads === 1) return reply(200, deposit());
        readsSincePaid ??= 0;
        return reply(200, deposit({ status: "succeeded", completedAt: "2026-12-09T10:05:00Z" }));
      }),
      contractHandler("getPortfolio", () => {
        if (readsSincePaid !== null) readsSincePaid += 1;
        // Trading applies the credit from the payments event, here only by the third read after payments said so.
        return reply(200, credits(readsSincePaid !== null && readsSincePaid >= 3 ? 1250 : 0));
      }),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    expect(await screen.findByRole("link", { name: "Balance: 0.00 credits" })).toBeInTheDocument();
    await advance(DEPOSIT_POLL_MS);
    expect(await screen.findByText(/Deposit complete/)).toBeInTheDocument();
    await waitFor(() => expect(readsSincePaid).toBe(1));
    await advance(BALANCE_RECHECK_PAUSES_MS[0] ?? 0);
    await waitFor(() => expect(readsSincePaid).toBe(2));
    expect(screen.getByRole("link", { name: "Balance: 0.00 credits" })).toBeInTheDocument();
    await advance(BALANCE_RECHECK_PAUSES_MS[1] ?? 0);
    expect(await screen.findByRole("link", { name: "Balance: 1,250.00 credits" })).toBeInTheDocument();

    await advance(60_000);
    expect(readsSincePaid).toBe(3);
  });

  it("stops reading after about 15 seconds when the balance does not move", async () => {
    useFakeClock();
    sessionStorage.setItem(PENDING_DEPOSIT_KEY, deposit().id);
    let depositReads = 0;
    let readsSincePaid: number | null = null;
    server.use(
      contractHandler("getDeposit", () => {
        if (++depositReads === 1) return reply(200, deposit());
        readsSincePaid ??= 0;
        return reply(200, deposit({ status: "succeeded", completedAt: "2026-12-09T10:05:00Z" }));
      }),
      contractHandler("getPortfolio", () => {
        if (readsSincePaid !== null) readsSincePaid += 1;
        return reply(200, credits(1250));
      }),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });
    await screen.findByRole("link", { name: "Balance: 1,250.00 credits" });
    await advance(DEPOSIT_POLL_MS);
    expect(await screen.findByText(/Deposit complete/)).toBeInTheDocument();

    // One pause at a time: each read must reach the service before the next one replaces it.
    let expected = 1;
    await waitFor(() => expect(readsSincePaid).toBe(expected));
    for (const pause of BALANCE_RECHECK_PAUSES_MS) {
      await advance(pause);
      expected += 1;
      await waitFor(() => expect(readsSincePaid).toBe(expected));
    }
    await advance(60_000);
    expect(readsSincePaid).toBe(BALANCE_RECHECK_PAUSES_MS.length + 1);
    expect(BALANCE_RECHECK_PAUSES_MS.reduce((sum, pause) => sum + pause, 0)).toBeLessThanOrEqual(15_000);
  });

  it("follows a withdrawal: the header reads again when trading takes the credits", async () => {
    let debited = false;
    server.use(
      contractHandler("getPortfolio", () => reply(200, credits(debited ? 100 : 300))),
      contractHandler("createWithdrawal", () => reply(202, withdrawal({ amount: 200, status: "requested" }), { headers: { Location: `/v1/withdrawals/${withdrawal().id}` } })),
      contractHandler("getWithdrawal", () => {
        debited = true;
        return reply(200, withdrawal({ amount: 200, status: "debited" }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await screen.findByRole("link", { name: "Balance: 300.00 credits" });

    const user = typing();
    await user.type(screen.getByLabelText("Credits to withdraw"), "200");
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText(/taken from your balance/)).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Balance: 100.00 credits" })).toBeInTheDocument();
  });

  it("is not there for a platform admin", async () => {
    renderApp({ user: platformAdminOidc(), path: "/profile" });
    await screen.findByRole("heading", { name: "Profile" });
    expect(screen.queryByRole("link", { name: /Balance/ })).not.toBeInTheDocument();
  });

  it("says when the balance cannot be read", async () => {
    server.use(contractHandler("getPortfolio", () => unavailable("trading_unavailable", 4)));
    renderApp({ user: traderOidc(), path: "/profile" });
    expect(await screen.findByText("Balance unavailable")).toBeInTheDocument();
  });
});

describe("wallet numbers", () => {
  it("shows the balance and refuses to send a withdrawal above what may be withdrawn", async () => {
    let sent = false;
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: 300_000_000, withdrawableCredits: 300 }))),
      contractHandler("createWithdrawal", () => {
        sent = true;
        return reply(400, {});
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await waitFor(() => expect(stat("Balance")).toBe("300.00 credits (EUR 3.00)"));
    expect(stat("You can withdraw")).toBe("300.00 credits (EUR 3.00)");
    const user = typing();

    await user.type(screen.getByLabelText("Credits to withdraw"), "301");
    await user.click(screen.getByRole("button", { name: "Withdraw" }));

    expect(await screen.findByText("You can withdraw at most 300 credits now.")).toBeInTheDocument();
    expect(sent).toBe(false);
  });

  it("reads the balance again once a withdrawal is under way", async () => {
    let withdrawn = false;
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: (withdrawn ? 100 : 300) * 1_000_000, withdrawableCredits: withdrawn ? 100 : 300 }))),
      contractHandler("createWithdrawal", () => {
        withdrawn = true;
        return reply(200, withdrawal({ amount: 200, status: "paid_out", completedAt: "2026-12-09T10:00:01Z" }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await waitFor(() => expect(stat("Balance")).toBe("300.00 credits (EUR 3.00)"));
    const user = typing();

    await user.type(screen.getByLabelText("Credits to withdraw"), "200");
    await user.click(screen.getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(stat("Balance")).toBe("100.00 credits (EUR 1.00)"));
    expect(stat("You can withdraw")).toBe("100.00 credits (EUR 1.00)");
  });

  it("reads the balance again after trading refused a withdrawal for too few credits", async () => {
    let refused = false;
    server.use(
      contractHandler("getPortfolio", () => reply(200, credits(refused ? 60 : 960))),
      contractHandler("createWithdrawal", () => {
        // Another tab took most of the credits meanwhile.
        refused = true;
        return reply(409, problem(409, "Conflict", { code: "insufficient_credits", detail: "The user has too few credits for this withdrawal" }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await waitFor(() => expect(stat("You can withdraw")).toBe("960.00 credits (EUR 9.60)"));
    const user = typing();

    await user.type(screen.getByLabelText("Credits to withdraw"), "500");
    await user.click(screen.getByRole("button", { name: "Withdraw" }));

    expect(await screen.findByText(/Your balance is too low for this amount/)).toBeInTheDocument();
    await waitFor(() => expect(stat("You can withdraw")).toBe("60.00 credits (EUR 0.60)"));
    expect(stat("Balance")).toBe("60.00 credits (EUR 0.60)");
    expect(await screen.findByRole("link", { name: "Balance: 60.00 credits" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText("You can withdraw at most 60 credits now.")).toBeInTheDocument();
  });
});

describe("amounts in micro-units", () => {
  it.each([
    [0, "0.00"],
    [1, "0.00"],
    [9_999, "0.00"],
    [10_000, "0.01"],
    [999_999, "0.99"],
    [1_000_000, "1.00"],
    [12_500_000, "12.50"],
    [9_840_335_694, "9,840.33"],
    [-2_250_000, "-2.25"],
    [-2_259_999, "-2.25"],
    [-5_000, "0.00"],
    [Number.MAX_SAFE_INTEGER, "9,007,199,254.74"],
  ])("%i is %s, two decimals rounded toward zero", (micro, text) => {
    expect(formatMicro(micro)).toBe(text);
  });

  it("always says credits, and rounds the euros down to whole credits", () => {
    expect(formatMicroCredits(1_000_000)).toBe("1.00 credits (EUR 0.01)");
    expect(formatMicroCredits(1_999_999)).toBe("1.99 credits (EUR 0.01)");
    expect(formatMicroCredits(1_250_500_000)).toBe("1,250.50 credits (EUR 12.50)");
  });

  it("prints whole credits like a balance", () => {
    expect(formatCreditsLikeBalance(9_840)).toBe("9,840.00 credits (EUR 98.40)");
    expect(formatCreditsLikeBalance(0)).toBe("0.00 credits (EUR 0.00)");
  });
});
