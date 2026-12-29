import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AMOUNT_MAX, PENDING_DEPOSIT_KEY, recallDeposit, rememberDeposit } from "../src/api/payments";
import { goToExternal } from "../src/lib/navigation";
import { DEPOSIT_POLL_MAX, DEPOSIT_POLL_MS } from "../src/pages/wallet/DepositReturnPage";
import { WITHDRAWAL_POLL_MAX, WITHDRAWAL_POLL_MS } from "../src/pages/wallet/WithdrawalProgress";
import { useFakeClock } from "./support/clock";
import { API_BASE, contractHandler, problem, reply, unauthorized, unavailable } from "./support/contract";
import { CHECKOUT_URL, deposit, organization, platformAdminOidc, portfolio, quietHandlers, tenantAdminOidc, traderOidc, withdrawal } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

// jsdom cannot leave the page, so the jump to the provider is a spy.
vi.mock("../src/lib/navigation", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), goToExternal: vi.fn() }));

beforeEach(() => {
  vi.mocked(goToExternal).mockClear();
  // Enough credits for any amount, so the withdrawals here reach the service and its refusals.
  const rich = portfolio({ balanceMicro: AMOUNT_MAX * 1_000_000, withdrawableCredits: AMOUNT_MAX });
  server.use(contractHandler("getPortfolio", () => reply(200, rich)), ...quietHandlers());
});

const typing = () => userEvent.setup({ delay: null });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const linkTo = (kind: "deposits" | "withdrawals", id: string) => ({ Location: `/v1/${kind}/${id}` });
const started = () => reply(201, deposit(), { headers: linkTo("deposits", deposit().id) });
const keyOf = (request: Request) => request.headers.get("Idempotency-Key") ?? "";
const PAID = "2026-11-11T10:05:00Z";
const PROBLEM_JSON = { "Content-Type": "application/problem+json" };

async function submit(label: string, amount: string, button: string) {
  const user = typing();
  const field = await screen.findByLabelText(label);
  await user.clear(field);
  if (amount !== "") await user.type(field, amount);
  await user.click(screen.getByRole("button", { name: button }));
}

describe("the balance in other currencies", () => {
  const rates = { base: "EUR", rates: { CHF: 0.9318, GBP: 0.8731, USD: 1.1742 }, publishedAt: "2026-11-11T00:00:01.000Z" };
  const holding = (credits: number) => contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: credits * 1_000_000 + 999_999, withdrawableCredits: credits })));
  const about = () => screen.queryByText(/^Your balance is about/);

  it("shows what the balance is about worth, of which day, and that it is for information only", async () => {
    server.use(holding(1250), contractHandler("getExchangeRates", () => reply(200, rates)));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await waitFor(() => expect(about()).toHaveTextContent("Your balance is about CHF 11.65, GBP 10.91, USD 14.68 at the rates of"));
    expect(about()).toHaveTextContent("2026. For information only: you pay and are paid in euros.");
  });

  it("shows no such line for an empty wallet", async () => {
    const read = vi.fn(() => reply(200, rates));
    server.use(contractHandler("getPortfolio", () => reply(200, portfolio())), contractHandler("getExchangeRates", read));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await waitFor(() => expect(read).toHaveBeenCalled());
    await screen.findByText("You can withdraw");
    expect(about()).toBeNull();
  });

  it.each([
    ["payments has none", () => reply(404, problem(404, "Not Found", { code: "exchange_rates_unknown" }))],
    ["payments is down", () => unavailable("database_unavailable")],
  ])("leaves the wallet as it is when %s", async (_why, answer) => {
    const read = vi.fn(answer);
    server.use(holding(1250), contractHandler("getExchangeRates", read));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(await screen.findAllByText(/1,250\.\d\d credits/)).not.toHaveLength(0);
    expect(about()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("deposit", () => {
  const startDeposit = (amount: string) => submit("Credits to deposit", amount, "Go to payment");

  it("shows the amount in euros while it is typed", async () => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await typing().type(await screen.findByLabelText("Credits to deposit"), "1250");
    expect(screen.getByLabelText("Credits to deposit")).toHaveAccessibleDescription("1,250 credits (EUR 12.50). 1 credit is 1 euro cent.");
  });

  it("starts the deposit with an Idempotency-Key, keeps its id and opens the payment page", async () => {
    const sent: { key: string; body: unknown }[] = [];
    server.use(
      contractHandler("createDeposit", ({ request, body }) => {
        sent.push({ key: keyOf(request), body });
        return started();
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/wallet" });

    await startDeposit("1250");

    await waitFor(() => expect(goToExternal).toHaveBeenCalledWith(CHECKOUT_URL));
    expect(sent).toEqual([{ key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string, body: { amount: 1250 } }]);
    expect(recallDeposit()).toBe(deposit().id);
    expect(screen.getByText("Opening the payment page...")).toBeInTheDocument();
  });

  it("sends one request for a double click", async () => {
    const keys: string[] = [];
    let answer: (response: Response) => void = () => undefined;
    server.use(
      contractHandler("createDeposit", ({ request }) => {
        keys.push(keyOf(request));
        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    const user = typing();
    await user.type(await screen.findByLabelText("Credits to deposit"), "1250");
    await user.dblClick(screen.getByRole("button", { name: "Go to payment" }));

    await waitFor(() => expect(keys).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Go to payment" })).toBeDisabled();
    answer(started());
    await waitFor(() => expect(goToExternal).toHaveBeenCalledOnce());
    expect(keys).toHaveLength(1);
  });

  it("is usable again when Back restores the page from the back-forward cache", async () => {
    server.use(contractHandler("createDeposit", started));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("1250");
    await screen.findByText("Opening the payment page...");

    act(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
    expect(screen.getByRole("button", { name: "Go to payment" })).toBeDisabled();
    act(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    expect(screen.getByRole("button", { name: "Go to payment" })).toBeEnabled();
    expect(screen.queryByText("Opening the payment page...")).not.toBeInTheDocument();
  });

  it.each(["", "0", "-5", "12.5", "1e3", "ten", "1000001"])("refuses the amount %j before any request", async (amount) => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit(amount);
    expect(await screen.findByText("Enter a whole number of credits from 1 to 1,000,000.", { selector: "p.field-error" })).toBeInTheDocument();
    expect(screen.getByLabelText("Credits to deposit")).toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    ["Credits to deposit", "Go to payment"],
    ["Credits to withdraw", "Withdraw"],
  ])("states the rule once and drops the error as soon as %s changes", async (label, button) => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await submit(label, "0", button);
    const field = screen.getByLabelText(label);
    expect(field).toHaveAccessibleDescription("1 credit is 1 euro cent. Enter a whole number of credits from 1 to 1,000,000.");

    const user = typing();
    await user.clear(field);
    await user.type(field, "100");
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText(/Enter a whole number/, { selector: "p.field-error" })).not.toBeInTheDocument();
    expect(field).toHaveAccessibleDescription("100 credits (EUR 1.00). 1 credit is 1 euro cent.");
  });

  it("sends the same key again after a 503, so the service finishes the first try", async () => {
    const keys: string[] = [];
    server.use(
      contractHandler("createDeposit", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1 ? unavailable("provider_unavailable", 9) : started();
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");
    expect(await screen.findByRole("alert")).toHaveTextContent("Press the button again in about 9 seconds with the same amount");
    await typing().click(screen.getByRole("button", { name: "Go to payment" }));

    await waitFor(() => expect(goToExternal).toHaveBeenCalled());
    expect(keys).toEqual([keys[0], keys[0]]);
  });

  it("says that a deposit waits while the provider is away: payments has it, and the same amount goes on with it", async () => {
    server.use(contractHandler("createDeposit", () => unavailable("provider_unavailable")));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("300");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The deposit waits for the payment provider");
    expect(alert).toHaveTextContent("You were not charged.");
    expect(alert).toHaveTextContent("with the same amount, and the same deposit goes on");
    expect(alert).not.toHaveTextContent("not started");
  });

  it("says that deposits are paused, and that the ones under way are not", async () => {
    server.use(contractHandler("createDeposit", () => reply(503, problem(503, "Service Unavailable", { code: "deposits_paused", detail: "New deposits are paused for now; try again later" }), { headers: { "Retry-After": "60" } })));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The deposit was not started");
    expect(alert).toHaveTextContent("New deposits are paused for now");
    expect(alert).not.toHaveTextContent("Service Unavailable");
    expect(screen.getByText("You were not charged. Deposits you have already started go on.")).toBeInTheDocument();
    expect(goToExternal).not.toHaveBeenCalled();
  });

  it("says how long to wait when the day is used up", async () => {
    const dayUsedUp = problem(429, "Too Many Requests", { code: "too_many_deposits", detail: "The user has made too many deposits in the last 24 hours; try again later" });
    server.use(contractHandler("createDeposit", () => reply(429, dayUsedUp, { headers: { "Retry-After": "30600" } })));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("300");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The deposit was not started");
    expect(alert).toHaveTextContent("too many deposits in the last 24 hours");
    expect(alert).toHaveTextContent("Try again in about 9 hours");
    expect(alert).not.toHaveTextContent("Too Many Requests");
  });

  describe("with too many open ones", () => {
    const tooMany = () =>
      contractHandler("createDeposit", () =>
        reply(409, problem(409, "Conflict", { code: "too_many_open_deposits", detail: "The user has too many deposits that are not paid yet: pay or cancel one, or wait until they expire" })),
      );

    it("leaves the way out to the service when the organization's limit is reached: the user may have none to pay", async () => {
      const detail = "The organization has too many deposits that are not paid yet; try again once some are paid or expire";
      server.use(contractHandler("createDeposit", () => reply(409, problem(409, "Conflict", { code: "too_many_open_deposits", detail }))));
      renderApp({ user: traderOidc(), path: "/wallet" });
      await startDeposit("300");

      expect(await screen.findByRole("alert")).toHaveTextContent(detail);
      expect(screen.queryByText(/pay or cancel/i)).not.toBeInTheDocument();
    });

    it("says how to get on, and leads to the one this tab started last", async () => {
      rememberDeposit(deposit().id);
      server.use(tooMany(), contractHandler("getDeposit", () => reply(200, deposit())));
      renderApp({ user: traderOidc(), path: "/wallet" });
      await startDeposit("300");

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The deposit was not started");
      expect(alert).not.toHaveTextContent("Conflict");
      expect(screen.getByText(/ends by itself after 30 minutes/)).toBeInTheDocument();
      expect(await screen.findByRole("link", { name: "Go on with the deposit of 1,250 credits (EUR 12.50)" })).toHaveAttribute("href", CHECKOUT_URL);
    });

    it.each([
      ["is over", () => reply(200, deposit({ status: "succeeded" }))],
      ["has no payment page yet", () => reply(200, deposit({ checkoutUrl: null }))],
      ["has an address the app does not open", () => reply(200, deposit({ checkoutUrl: "javascript:alert(1)" }))],
      ["belongs to another organization", () => reply(404, problem(404, "Not Found", { code: "deposit_not_found" }))],
    ])("shows no link when that one %s", async (_case, answer) => {
      const read = vi.fn(answer);
      rememberDeposit(deposit().id);
      server.use(tooMany(), contractHandler("getDeposit", read));
      renderApp({ user: traderOidc(), path: "/wallet" });
      await startDeposit("300");
      expect(await screen.findByText(/ends by itself after 30 minutes/)).toBeInTheDocument();
      await waitFor(() => expect(read).toHaveBeenCalled());
      expect(screen.queryByRole("link", { name: /Go on with the deposit/ })).not.toBeInTheDocument();
    });
  });

  it("sends the same key again when the gateway stopped waiting for the first answer", async () => {
    const keys: string[] = [];
    server.use(
      http.post(`${API_BASE}/v1/deposits`, ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1 ? new HttpResponse("Gateway Timeout", { status: 504 }) : HttpResponse.json(deposit(), { status: 200 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");
    expect(await screen.findByRole("alert")).toHaveTextContent("The service is not available");
    await startDeposit("300");

    await waitFor(() => expect(goToExternal).toHaveBeenCalled());
    expect(keys).toEqual([keys[0], keys[0]]);
  });

  it.each([
    ["no answer", () => HttpResponse.error()],
    ["the gateway's 502", () => new HttpResponse("Bad Gateway", { status: 502 })],
    ["a failure nobody expected", () => HttpResponse.json(problem(500, "Internal Server Error", { code: "internal_error" }), { status: 500, headers: PROBLEM_JSON })],
  ])("does not say that a deposit failed after %s, but that the same one can go on", async (_name, answer) => {
    server.use(http.post(`${API_BASE}/v1/deposits`, answer));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("It is not known yet whether the deposit was started");
    expect(alert).toHaveTextContent("You were not charged");
    expect(alert).toHaveTextContent("the same deposit goes on");
    expect(alert).not.toHaveTextContent("The deposit was not started");
    // Still there, so pressing the button again is the same deposit.
    expect(screen.getByLabelText("Credits to deposit")).toHaveValue("300");
  });

  it("keeps the key of a lost answer while another amount is refused in between", async () => {
    const keys: Record<string, string[]> = {};
    server.use(
      http.post(`${API_BASE}/v1/deposits`, async ({ request }) => {
        const { amount } = (await request.clone().json()) as { amount: number };
        (keys[amount] ??= []).push(keyOf(request));
        if (amount === 400) return HttpResponse.json(problem(400, "Bad Request", { code: "validation_failed" }), { status: 400, headers: { "Content-Type": "application/problem+json" } });
        return keys[amount]?.length === 1 ? HttpResponse.error() : HttpResponse.json(deposit(), { status: 200 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");
    expect(await screen.findByRole("alert")).toHaveTextContent("The server cannot be reached");
    await startDeposit("400");
    await waitFor(() => expect(keys[400]).toHaveLength(1));
    await startDeposit("300");

    await waitFor(() => expect(goToExternal).toHaveBeenCalled());
    expect(keys[300]).toEqual([keys[300]?.[0], keys[300]?.[0]]);
    expect(keys[400]?.[0]).not.toBe(keys[300]?.[0]);
  });

  it("makes a new key for another amount, and after an answer that settles the attempt", async () => {
    const keys: string[] = [];
    server.use(
      contractHandler("createDeposit", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1 ? unavailable("provider_unavailable", 1) : reply(422, problem(422, "Key reused", { code: "idempotency_key_reused", detail: "This key came with another body." }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("300");
    await screen.findByRole("alert");
    await startDeposit("400");
    expect(await screen.findByText("This key came with another body.")).toBeInTheDocument();
    await startDeposit("400");

    await waitFor(() => expect(keys).toHaveLength(3));
    expect(new Set(keys).size).toBe(3);
  });

  it("keeps the key while the provider has no payment page yet, and goes on with the same deposit", async () => {
    const keys: string[] = [];
    server.use(
      contractHandler("createDeposit", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1 ? reply(201, deposit({ checkoutUrl: null }), { headers: linkTo("deposits", deposit().id) }) : reply(200, deposit());
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await startDeposit("1250");
    expect(await screen.findByText(/payment page is not ready yet/)).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Go to payment" }));

    await waitFor(() => expect(goToExternal).toHaveBeenCalledWith(CHECKOUT_URL));
    expect(keys[1]).toBe(keys[0]);
  });

  it("never opens an address that is not http or https", async () => {
    server.use(contractHandler("createDeposit", () => reply(201, deposit({ checkoutUrl: "javascript:alert(1)" }), { headers: linkTo("deposits", deposit().id) })));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("1250");
    expect(await screen.findByText(/address the app does not open/)).toBeInTheDocument();
    expect(goToExternal).not.toHaveBeenCalled();
  });

  it("opens the return page when the same attempt already ended", async () => {
    const done = deposit({ status: "succeeded", completedAt: PAID });
    server.use(contractHandler("createDeposit", () => reply(200, done)), contractHandler("getDeposit", () => reply(200, done)));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("1250");
    expect(await screen.findByText("Deposit complete: 1,250 credits (EUR 12.50) added to your balance.")).toBeInTheDocument();
  });

  it.each([
    [400, "Bad Request"],
    [403, "Forbidden"],
  ])("shows a %i in the service's words", async (status, title) => {
    server.use(contractHandler("createDeposit", () => reply(status, problem(status, title, { detail: "Said by payments." }))));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("1250");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The deposit was not started");
    expect(alert).toHaveTextContent("Said by payments.");
  });

  it("ends the session on a 401", async () => {
    server.use(contractHandler("createDeposit", unauthorized));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await startDeposit("1250");
    expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
  });
});

describe("withdrawal", () => {
  const withdraw = (amount: string) => submit("Credits to withdraw", amount, "Withdraw");

  it("follows a 202 until the payout is sent, then stops reading", async () => {
    useFakeClock();
    const steps = ["requested", "debited", "paid_out"] as const;
    let reads = 0;
    let sent: unknown;
    server.use(
      contractHandler("createWithdrawal", ({ body }) => {
        sent = body;
        return reply(202, withdrawal({ status: "requested" }), { headers: linkTo("withdrawals", withdrawal().id) });
      }),
      contractHandler("getWithdrawal", ({ params }) => {
        const status = steps[Math.min(reads++, steps.length - 1)] ?? "paid_out";
        return reply(200, withdrawal({ id: params["id"] ?? "", status, completedAt: status === "paid_out" ? PAID : null }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    expect(await screen.findByText("Requested 500 credits (EUR 5.00); taking the credits from your balance.")).toBeInTheDocument();
    expect(sent).toEqual({ amount: 500 });
    await advance(WITHDRAWAL_POLL_MS);
    expect(await screen.findByText(/taken from your balance; the payout is on its way/)).toBeInTheDocument();
    await advance(WITHDRAWAL_POLL_MS);
    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();

    await advance(WITHDRAWAL_POLL_MS * 5);
    expect(reads).toBe(3);
  });

  it("takes no second withdrawal while one is under way, and lists every one made", async () => {
    useFakeClock();
    const ids = ["5e6f7a8b-0000-4000-8000-000000000001", "5e6f7a8b-0000-4000-8000-000000000002"];
    let made = 0;
    let paid = false;
    server.use(
      contractHandler("createWithdrawal", () => {
        const id = ids[made++] ?? "";
        return reply(202, withdrawal({ id, amount: 1, status: "requested" }), { headers: linkTo("withdrawals", id) });
      }),
      contractHandler("getWithdrawal", ({ params }) =>
        reply(200, withdrawal({ id: params["id"] ?? "", amount: 1, status: paid ? "paid_out" : "debited", completedAt: paid ? PAID : null })),
      ),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("1");
    expect(await screen.findByText("The next withdrawal can start once this one is done.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeDisabled();
    expect(screen.getByLabelText("Credits to withdraw")).toHaveValue("");
    await typing().click(screen.getByRole("button", { name: "Withdraw" }));
    expect(made).toBe(1);

    paid = true;
    await advance(WITHDRAWAL_POLL_MS);
    expect(await screen.findByText("Paid out: 1 credit (EUR 0.01).")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeEnabled();
    expect(screen.queryByText(/next withdrawal can start/)).not.toBeInTheDocument();

    await withdraw("1");
    await waitFor(() => expect(screen.getAllByText("Paid out: 1 credit (EUR 0.01).")).toHaveLength(2));
    expect(made).toBe(2);
  });

  it("sends one request for a double click", async () => {
    const keys: string[] = [];
    let answer: (response: Response) => void = () => undefined;
    server.use(
      contractHandler("createWithdrawal", ({ request }) => {
        keys.push(keyOf(request));
        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    const user = typing();
    await user.type(await screen.findByLabelText("Credits to withdraw"), "500");
    await user.dblClick(screen.getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(keys).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeDisabled();
    answer(reply(200, withdrawal({ status: "paid_out", completedAt: PAID })));
    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
    expect(keys).toHaveLength(1);
  });

  it("empties the amount after a withdrawal that ended at once, so another press does not repeat it", async () => {
    let made = 0;
    server.use(contractHandler("createWithdrawal", () => (made++, reply(200, withdrawal({ amount: 1, status: "paid_out", completedAt: PAID })))));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("1");
    expect(await screen.findByText("Paid out: 1 credit (EUR 0.01).")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Withdraw" }));

    expect(await screen.findByText(/Enter a whole number of credits/, { selector: "p.field-error" })).toBeInTheDocument();
    expect(made).toBe(1);
  });

  it("explains a payout that failed and was refunded", async () => {
    useFakeClock();
    const steps = ["failed", "refunded"] as const;
    let reads = 0;
    server.use(
      contractHandler("createWithdrawal", () => reply(202, withdrawal(), { headers: linkTo("withdrawals", withdrawal().id) })),
      contractHandler("getWithdrawal", () => reply(200, withdrawal({ status: steps[Math.min(reads++, 1)] ?? "refunded", reason: "declined" }))),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    expect(await screen.findByText(/on their way back to your balance/)).toBeInTheDocument();
    await advance(WITHDRAWAL_POLL_MS);
    expect(await screen.findByText(/credits are back in your balance/)).toBeInTheDocument();
  });

  it.each([
    ["paid_out", null, "Paid out: 500 credits (EUR 5.00)."],
    ["rejected", "insufficient_credits", "Rejected: your balance is too low, so no credits were taken."],
    ["rejected", "trading_unavailable", "Rejected: trading was not available, so no credits were taken. Try again later."],
    ["refunded", "payout_lost", "The payout failed and your credits are back in your balance."],
  ] as const)("shows a withdrawal that already ended (%s, %s) without reading it", async (status, reason, text) => {
    const read = vi.fn(() => reply(200, withdrawal()));
    server.use(contractHandler("createWithdrawal", () => reply(200, withdrawal({ status, reason, completedAt: PAID }))), contractHandler("getWithdrawal", read));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await withdraw("500");
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it("says plainly when the balance is too low (409)", async () => {
    server.use(
      contractHandler("createWithdrawal", () =>
        reply(409, problem(409, "Insufficient credits", { code: "insufficient_credits", detail: "The balance is 100 credits.", withdrawalId: withdrawal().id }), {
          headers: linkTo("withdrawals", withdrawal().id),
        }),
      ),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await withdraw("500");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The withdrawal was not made");
    expect(alert).toHaveTextContent("The balance is 100 credits.");
    expect(screen.getByText(/Your balance is too low for this amount/)).toBeInTheDocument();
  });

  it("shows trading's 503 with its wait, and the next try gets a new key because the rejection is stored", async () => {
    const keys: string[] = [];
    server.use(
      contractHandler("createWithdrawal", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1
          ? reply(503, problem(503, "Trading unavailable", { code: "trading_unavailable", withdrawalId: withdrawal().id }), {
              headers: { "Retry-After": "30", ...linkTo("withdrawals", withdrawal().id) },
            })
          : reply(200, withdrawal({ status: "paid_out", completedAt: PAID }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 30 seconds.");
    expect(screen.getByText(/Trading cannot take the credits right now/)).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Withdraw" }));

    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("says how long to wait when the day is used up", async () => {
    const dayUsedUp = problem(429, "Too Many Requests", { code: "too_many_withdrawals", detail: "The user has made too many withdrawals in the last 24 hours; try again later" });
    server.use(contractHandler("createWithdrawal", () => reply(429, dayUsedUp, { headers: { "Retry-After": "600" } })));
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The withdrawal was not made");
    expect(alert).toHaveTextContent("too many withdrawals in the last 24 hours");
    expect(alert).toHaveTextContent("Try again in about 10 minutes");
    expect(alert).not.toHaveTextContent("Too Many Requests");
  });

  it("says that withdrawals are paused, and tries again with the same key", async () => {
    const keys: string[] = [];
    server.use(
      contractHandler("createWithdrawal", ({ request }) => {
        keys.push(keyOf(request));
        return keys.length === 1
          ? reply(503, problem(503, "Service Unavailable", { code: "withdrawals_paused", detail: "New withdrawals are paused for now; try again later" }), { headers: { "Retry-After": "60" } })
          : reply(200, withdrawal({ status: "paid_out", completedAt: PAID }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("New withdrawals are paused for now");
    expect(alert).not.toHaveTextContent("Service Unavailable");
    expect(screen.getByText("Nothing was taken from your balance. Withdrawals you have already made go on.")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Withdraw" }));

    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
    expect(keys).toEqual([keys[0], keys[0]]);
  });

  it("keeps the key after a 503 that stored nothing, and after a lost answer", async () => {
    const keys: string[] = [];
    server.use(
      http.post(`${API_BASE}/v1/withdrawals`, ({ request }) => {
        keys.push(keyOf(request));
        if (keys.length === 1) return HttpResponse.json(problem(503, "Service unavailable", { code: "tenant_not_ready" }), { status: 503, headers: { "Content-Type": "application/problem+json", "Retry-After": "3" } });
        if (keys.length === 2) return HttpResponse.error();
        return HttpResponse.json(withdrawal({ status: "paid_out", completedAt: PAID }), { status: 200 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    const again = () => typing().click(screen.getByRole("button", { name: "Withdraw" }));

    await withdraw("500");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 3 seconds.");
    await again();
    expect(await screen.findByText(/The server cannot be reached/)).toBeInTheDocument();
    await again();

    expect(await screen.findByText(/Paid out: 500 credits \(EUR 5\.00\)\.$/)).toBeInTheDocument();
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
  });

  it("does not say that a withdrawal failed when the gateway stopped waiting, and reads the balance again", async () => {
    let reads = 0;
    server.use(
      http.post(`${API_BASE}/v1/withdrawals`, () => new HttpResponse("Gateway Timeout", { status: 504 })),
      contractHandler("getPortfolio", () => {
        reads += 1;
        return reply(200, portfolio({ balanceMicro: AMOUNT_MAX * 1_000_000, withdrawableCredits: AMOUNT_MAX }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    const before = reads;

    await withdraw("500");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("It is not known yet whether your withdrawal of 500 credits was made");
    expect(alert).toHaveTextContent("it is never paid out twice");
    expect(alert).not.toHaveTextContent("The withdrawal was not made");
    await waitFor(() => expect(reads).toBeGreaterThan(before));
  });

  it("says that a repeat brought back the first withdrawal, and makes another one at the next press", async () => {
    const keys: string[] = [];
    server.use(
      http.post(`${API_BASE}/v1/withdrawals`, ({ request }) => {
        keys.push(keyOf(request));
        if (keys.length === 1) return HttpResponse.error();
        const id = `5e6f7a8b-0000-4000-8000-00000000000${keys.length}`;
        return HttpResponse.json(withdrawal({ id, status: "paid_out", completedAt: PAID }), { status: 200 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    expect(await screen.findByText(/It is not known yet whether your withdrawal of 500 credits was made/)).toBeInTheDocument();
    await withdraw("500");
    expect(await screen.findByText("This is the withdrawal you sent before, not a second one. Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
    expect(screen.queryByText(/It is not known yet/)).not.toBeInTheDocument();
    expect(keys[1]).toBe(keys[0]);

    await withdraw("500");
    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("repeats a withdrawal of the whole balance although the first try took the credits", async () => {
    let requests = 0;
    server.use(
      contractHandler("getPortfolio", () => reply(200, portfolio(requests === 0 ? { balanceMicro: 500_000_000, withdrawableCredits: 500 } : { balanceMicro: 0, withdrawableCredits: 0 }))),
      http.post(`${API_BASE}/v1/withdrawals`, () => {
        requests += 1;
        return requests === 1 ? HttpResponse.error() : HttpResponse.json(withdrawal({ status: "paid_out", completedAt: PAID }), { status: 200 });
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });
    const shown = (text: RegExp) => waitFor(() => expect(screen.getByText("You can withdraw").nextElementSibling).toHaveTextContent(text));
    await shown(/^500\.00 credits/);

    await withdraw("500");
    await shown(/^0\.00 credits/);
    await withdraw("500");
    expect(await screen.findByText(/Paid out: 500 credits \(EUR 5\.00\)\./)).toBeInTheDocument();
    expect(requests).toBe(2);

    // Settled, so the same amount is a new withdrawal and more than there is.
    await withdraw("500");
    expect(await screen.findByText("You can withdraw at most 0 credits now.")).toBeInTheDocument();
    expect(requests).toBe(2);
  });

  it("still does not know when the repeat is refused before anybody looked for the first try, and does once it is answered", async () => {
    const refusal = (status: number, title: string, code: string) => HttpResponse.json(problem(status, title, { code }), { status, headers: PROBLEM_JSON });
    const answers = [
      () => HttpResponse.error(),
      () => refusal(503, "Not ready yet", "tenant_not_ready"),
      () => refusal(409, "Conflict", "insufficient_credits"),
    ];
    server.use(http.post(`${API_BASE}/v1/withdrawals`, () => (answers.shift() ?? HttpResponse.error)()));
    renderApp({ user: traderOidc(), path: "/wallet" });
    const again = () => typing().click(screen.getByRole("button", { name: "Withdraw" }));

    await withdraw("500");
    expect(await screen.findByText("The server cannot be reached")).toBeInTheDocument();
    await again();
    expect(await screen.findByText("Not ready yet")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("It is not known yet whether your withdrawal of 500 credits was made");
    await again();
    expect(await screen.findByText("The withdrawal was not made")).toBeInTheDocument();
    expect(screen.getByText("Your balance is too low for this amount. Nothing was taken from it.")).toBeInTheDocument();
  });

  it.each([
    [400, "Bad Request"],
    [403, "Forbidden"],
  ])("shows a %i in the service's words", async (status, title) => {
    server.use(contractHandler("createWithdrawal", () => reply(status, problem(status, title))));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await withdraw("500");
    expect(await screen.findByRole("alert")).toHaveTextContent(title);
  });

  it("refuses a wrong amount before any request", async () => {
    renderApp({ user: traderOidc(), path: "/wallet" });
    await withdraw("0");
    expect(await screen.findByText(/Enter a whole number of credits/, { selector: "p.field-error" })).toBeInTheDocument();
  });

  it("reads again after a 503 of the status, waiting as long as asked, and stops on a 404", async () => {
    useFakeClock();
    let reads = 0;
    server.use(
      contractHandler("createWithdrawal", () => reply(202, withdrawal(), { headers: linkTo("withdrawals", withdrawal().id) })),
      contractHandler("getWithdrawal", () => {
        reads += 1;
        if (reads === 1) return unavailable("tenant_not_ready", 4);
        if (reads === 2) return reply(200, withdrawal());
        return reply(404, problem(404, "Withdrawal not found"));
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    expect(await screen.findByText("Could not read the withdrawal's status")).toBeInTheDocument();
    // The read is tried again, so the page still follows the withdrawal and takes no other.
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeDisabled();
    await advance(WITHDRAWAL_POLL_MS);
    expect(reads).toBe(1);
    await advance(4000 - WITHDRAWAL_POLL_MS);
    await waitFor(() => expect(reads).toBe(2));
    await advance(WITHDRAWAL_POLL_MS);
    expect(await screen.findByText("Withdrawal not found")).toBeInTheDocument();
    // A 404 ends the reading, and with it the wait for this withdrawal.
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeEnabled();

    await advance(WITHDRAWAL_POLL_MS * 5);
    expect(reads).toBe(3);
  });

  it("stops after a while and offers to check again", async () => {
    useFakeClock();
    let reads = 0;
    server.use(
      contractHandler("createWithdrawal", () => reply(202, withdrawal(), { headers: linkTo("withdrawals", withdrawal().id) })),
      contractHandler("getWithdrawal", () => {
        reads += 1;
        return reply(200, withdrawal());
      }),
    );
    renderApp({ user: traderOidc(), path: "/wallet" });

    await withdraw("500");
    await waitFor(() => expect(reads).toBe(1));
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeDisabled();
    await advance(WITHDRAWAL_POLL_MS * WITHDRAWAL_POLL_MAX);
    expect(await screen.findByText(/taking longer than usual/)).toBeInTheDocument();
    expect(reads).toBe(WITHDRAWAL_POLL_MAX);
    // The page no longer follows it, so another withdrawal may start.
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeEnabled();

    await typing().click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(reads).toBe(WITHDRAWAL_POLL_MAX + 1));
  });
});

describe("a suspended organization", () => {
  const suspended = () =>
    contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ status: "suspended" })], nextCursor: null, identityPending: false }));

  it("takes no deposit, and says why", async () => {
    server.use(suspended());
    renderApp({ user: traderOidc(), path: "/wallet" });

    expect(await screen.findByText("No deposits while the organization is suspended.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to payment" })).toBeDisabled();
    expect(screen.getByLabelText("Credits to deposit")).toBeDisabled();
  });

  it("still pays credits out", async () => {
    server.use(suspended(), contractHandler("createWithdrawal", () => reply(200, withdrawal({ status: "paid_out", completedAt: PAID }))));
    renderApp({ user: traderOidc(), path: "/wallet" });
    await screen.findByText("No deposits while the organization is suspended.");

    await submit("Credits to withdraw", "500", "Withdraw");
    expect(await screen.findByText("Paid out: 500 credits (EUR 5.00).")).toBeInTheDocument();
  });
});

describe("deposit return pages", () => {
  const remember = () => sessionStorage.setItem(PENDING_DEPOSIT_KEY, deposit().id);
  const succeeded = () => deposit({ status: "succeeded", completedAt: PAID });

  it("waits for the payment to be confirmed, then stops reading", async () => {
    useFakeClock();
    remember();
    const ids: string[] = [];
    server.use(
      contractHandler("getDeposit", ({ params }) => {
        ids.push(params["id"] ?? "");
        return reply(200, ids.length < 3 ? deposit() : succeeded());
      }),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    expect(await screen.findByRole("heading", { name: "Deposit" })).toBeInTheDocument();
    expect(await screen.findByText(/Your payment is being confirmed/)).toBeInTheDocument();
    await advance(DEPOSIT_POLL_MS);
    expect(screen.getByText(/Your payment is being confirmed/)).toBeInTheDocument();
    await advance(DEPOSIT_POLL_MS);
    expect(await screen.findByText("Deposit complete: 1,250 credits (EUR 12.50) added to your balance.")).toBeInTheDocument();
    expect(screen.queryByText(/being confirmed/)).not.toBeInTheDocument();

    await advance(DEPOSIT_POLL_MS * 5);
    expect(ids).toEqual([deposit().id, deposit().id, deposit().id]);
  });

  it("tells a buyer on the cancel path that it checks for a payment anyway", async () => {
    remember();
    server.use(contractHandler("getDeposit", () => reply(200, deposit())));
    renderApp({ user: traderOidc(), path: "/deposits/cancelled" });
    expect(await screen.findByRole("heading", { name: "Deposit cancelled" })).toBeInTheDocument();
    expect(await screen.findByText(/You left the payment page/)).toBeInTheDocument();
  });

  it.each([
    ["declined", /payment was declined/],
    ["expired", /payment page expired/],
    ["provider_unavailable", /could not be reached in time/],
  ] as const)("explains a failed deposit (%s)", async (failureReason, text) => {
    remember();
    server.use(contractHandler("getDeposit", () => reply(200, deposit({ status: "failed", failureReason, completedAt: PAID }))));
    renderApp({ user: traderOidc(), path: "/deposits/success" });
    expect(await screen.findByText("The deposit did not go through.")).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the wallet" })).toHaveAttribute("href", "/wallet");
  });

  it("says so when the tab does not know the deposit", async () => {
    renderApp({ user: traderOidc(), path: "/deposits/success" });
    expect(await screen.findByText(/does not know which deposit/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open your wallet" })).toHaveAttribute("href", "/wallet");
  });

  it("shows a 404 and stops reading, no longer busy", async () => {
    useFakeClock();
    remember();
    let reads = 0;
    server.use(
      contractHandler("getDeposit", () => {
        reads += 1;
        return reply(404, problem(404, "Not Found", { detail: "No such deposit." }));
      }),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    expect(await screen.findByRole("alert")).toHaveTextContent("No such deposit.");
    await advance(DEPOSIT_POLL_MS * 5);
    expect(reads).toBe(1);
    expect(screen.getByRole("heading", { name: "Deposit" }).closest("section")).toHaveAttribute("aria-busy", "false");
  });

  it("waits as long as a 503 asks, then reads again", async () => {
    useFakeClock();
    remember();
    let reads = 0;
    server.use(contractHandler("getDeposit", () => (reads++ === 0 ? unavailable("tenant_not_ready", 3) : reply(200, succeeded()))));
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 3 seconds.");
    await advance(DEPOSIT_POLL_MS);
    expect(reads).toBe(1);
    await advance(1000);
    expect(await screen.findByText(/Deposit complete/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("stops after a while and offers to check again", async () => {
    useFakeClock();
    remember();
    let reads = 0;
    server.use(
      contractHandler("getDeposit", () => {
        reads += 1;
        return reply(200, deposit());
      }),
    );
    renderApp({ user: traderOidc(), path: "/deposits/success" });

    await waitFor(() => expect(reads).toBe(1));
    await advance(DEPOSIT_POLL_MS * DEPOSIT_POLL_MAX);
    expect(await screen.findByText(/has not confirmed the payment yet/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Deposit" }).closest("section")).toHaveAttribute("aria-busy", "false");

    await typing().click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(reads).toBe(DEPOSIT_POLL_MAX + 1));
    expect(screen.queryByText(/has not confirmed/)).not.toBeInTheDocument();
  });

  it("is closed to a platform admin", async () => {
    remember();
    renderApp({ user: platformAdminOidc(), path: "/deposits/success" });
    expect(await screen.findByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });
});
