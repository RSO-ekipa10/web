import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { NavigateFunction } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { goToExternal } from "../src/lib/navigation";
import { KEY_LIFETIME_MS } from "../src/lib/use-idempotency-key";
import { API_BASE, contractHandler, reply } from "./support/contract";
import { createFakeOidc, oidcUser, renewTo } from "./support/fake-oidc";
import { CHECKOUT_URL, deposit, OTHER_TENANT_ID, portfolio, quietHandlers, TENANT_ID, traderOidc, USER_ID, withdrawal } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

// jsdom cannot leave the page, so the jump to the provider is a spy.
vi.mock("../src/lib/navigation", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), goToExternal: vi.fn() }));

beforeEach(() => {
  vi.mocked(goToExternal).mockClear();
  // Enough credits for the withdrawals to be sent.
  const rich = portfolio({ balanceMicro: 100_000_000, withdrawableCredits: 100 });
  server.use(contractHandler("getPortfolio", () => reply(200, rich)), ...quietHandlers());
});

/** Opens the wallet as a reload does: nothing but the tab's storage is left of the page before. */
async function load() {
  cleanup();
  renderApp({ user: traderOidc(), path: "/wallet" });
  await screen.findByRole("form", { name: "Deposit" });
}

async function send(formName: "Deposit" | "Withdraw", amount: string) {
  const user = userEvent.setup({ delay: null });
  const form = screen.getByRole("form", { name: formName });
  const field = form.querySelector("input")!;
  await user.clear(field);
  await user.type(field, amount);
  await user.click(form.querySelector<HTMLButtonElement>("button[type=submit]")!);
}

/** Mocks the POST with these answers, one per request; returns the keys that came. An answer that never comes is in no contract. */
function answers(path: string, ...given: (() => Response | Promise<Response>)[]) {
  const keys: (string | null)[] = [];
  server.use(
    http.post(`${API_BASE}${path}`, ({ request }) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return given[keys.length - 1]!();
    }),
  );
  return keys;
}

const never = () => new Promise<Response>(() => undefined);

describe.each([
  { formName: "Deposit" as const, path: "/v1/deposits", made: () => reply(201, deposit()) },
  { formName: "Withdraw" as const, path: "/v1/withdrawals", made: () => reply(202, withdrawal({ status: "paid_out" })) },
])("$formName after a reload", ({ formName, path, made }) => {
  it.each([
    ["the answer was lost", () => HttpResponse.error()],
    ["the request was still under way", never],
  ])("sends the same amount under its key when %s, and another amount under a new one", async (_case, first) => {
    const keys = answers(path, first, () => HttpResponse.error(), made);
    await load();
    await send(formName, "20");
    await waitFor(() => expect(keys).toHaveLength(1));
    await load();
    await send(formName, "21");
    await waitFor(() => expect(keys).toHaveLength(2));
    await load();
    await send(formName, "20");
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
  });
});

it("finishes the deposit that had no payment page yet after a reload", async () => {
  const keys = answers("/v1/deposits", () => reply(201, deposit({ checkoutUrl: null })), () => reply(200, deposit()), () => reply(201, deposit()));
  await load();
  await send("Deposit", "20");
  await waitFor(() => expect(screen.getByRole("form", { name: "Deposit" })).toHaveAttribute("aria-busy", "false"));
  await load();
  await send("Deposit", "20");
  await waitFor(() => expect(goToExternal).toHaveBeenCalledWith(CHECKOUT_URL));
  expect(keys[1]).toBe(keys[0]);

  // That attempt is settled, so the next one is a deposit of its own.
  await load();
  await send("Deposit", "20");
  await waitFor(() => expect(keys).toHaveLength(3));
  expect(keys[2]).not.toBe(keys[0]);
});

describe("a withdrawal whose answer is not known, after a reload", () => {
  const notice = "It is not known yet whether your withdrawal of 20 credits was made";
  const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));
  const paidOut = () => reply(200, withdrawal({ amount: 20, status: "paid_out" }));
  const heading = () => screen.getByRole("heading", { name: "Withdraw" });

  /** Loses the answer to a withdrawal of 20 credits, and opens the page again. */
  async function lose() {
    await load();
    await send("Withdraw", "20");
    await screen.findByText(notice);
    await load();
  }

  it("is still listed, and sent again under its key", async () => {
    const keys = answers("/v1/withdrawals", () => HttpResponse.error(), paidOut);
    await lose();
    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("It was sent earlier from this tab");

    // The amount in the field is another matter.
    const field = screen.getByLabelText("Credits to withdraw");
    await userEvent.setup({ delay: null }).type(field, "7");
    await press("Send the same withdrawal again");
    expect(await screen.findByText(/This is the withdrawal you sent before, not a second one\. Paid out: 20 credits/)).toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    expect(field).toHaveValue("7");
    expect(heading()).toHaveFocus();
    expect(keys).toEqual([keys[0], keys[0]]);

    await load();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it("goes when the user forgets it, and the same amount is a new withdrawal then", async () => {
    const keys = answers("/v1/withdrawals", () => HttpResponse.error(), paidOut);
    await lose();
    await press("Forget this withdrawal");
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    expect(heading()).toHaveFocus();

    await send("Withdraw", "20");
    expect(await screen.findByText("Paid out: 20 credits (EUR 0.20).")).toBeInTheDocument();
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("is not sent under a new key once its own is more than a day old", async () => {
    const keys = answers("/v1/withdrawals", () => HttpResponse.error(), paidOut);
    await lose();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + KEY_LIFETIME_MS);
    await press("Send the same withdrawal again");
    expect(await screen.findByText(/^Nothing was sent\./)).toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    expect(keys).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("reads the balance again when its answer reached the page left before", async () => {
    let answerFirst: (response: Response) => void = () => undefined;
    let taken = false;
    server.use(contractHandler("getPortfolio", () => reply(200, portfolio({ balanceMicro: taken ? 80_000_000 : 100_000_000, withdrawableCredits: taken ? 80 : 100 }))));
    const keys = answers("/v1/withdrawals", () => new Promise((resolve) => (answerFirst = resolve)));
    const shown = (text: string) => waitFor(() => expect(screen.getByText("You can withdraw").nextElementSibling).toHaveTextContent(text));
    let navigate: NavigateFunction = () => undefined;
    renderApp({ user: traderOidc(), path: "/wallet", onNavigate: (value) => (navigate = value) });
    await screen.findByRole("form", { name: "Withdraw" });
    await send("Withdraw", "20");
    await waitFor(() => expect(keys).toHaveLength(1));
    await act(async () => navigate("/profile"));
    await act(async () => navigate("/wallet"));
    await shown("100.00 credits");

    taken = true;
    answerFirst(paidOut());
    await waitFor(() => expect(Object.keys(sessionStorage).filter((key) => key.endsWith(".withdraw"))).toEqual([]));
    await press("Send the same withdrawal again");
    expect(await screen.findByText(/^Nothing was sent\./)).toBeInTheDocument();
    await shown("80.00 credits");
    expect(keys).toHaveLength(1);
  });

  it.each([
    ["another user", { sub: "someone-else", organization: [TENANT_ID] }],
    ["another organization", { sub: USER_ID, organization: [OTHER_TENANT_ID] }],
  ])("goes from the open page when the session becomes one of %s", async (_case, next) => {
    answers("/v1/withdrawals", () => HttpResponse.error());
    const oidc = createFakeOidc(traderOidc());
    renderApp({ oidc, path: "/wallet" });
    await screen.findByRole("form", { name: "Withdraw" });
    await send("Withdraw", "20");
    await screen.findByText(notice);
    act(() => oidc.emit.loaded(oidcUser({ ...next, roles: ["trader"] })));
    expect(await screen.findByRole("form", { name: "Withdraw" })).toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    act(() => oidc.emit.loaded(traderOidc()));
    expect(await screen.findByText(notice)).toBeInTheDocument();
  });

  describe("when the token of the next request belongs to another tab's organization", () => {
    /** The wallet with a token that has run out; its renewal names Globex, where another tab went on. */
    async function loadLeftBehind() {
      cleanup();
      const oidc = renderApp({ user: traderOidc(), path: "/wallet" });
      await screen.findByRole("form", { name: "Withdraw" });
      oidc.user = oidcUser({ sub: USER_ID, roles: ["trader"], organization: [TENANT_ID], expired: true });
      renewTo(oidc, oidcUser({ sub: USER_ID, organization: { [OTHER_TENANT_ID]: { groups: ["/trader"] }, [TENANT_ID]: {} } }));
    }
    const leftBehind = () => screen.findByRole("heading", { level: 1, name: "Another tab has moved on" });

    it("is not sent there, and keeps its key for the way back", async () => {
      const keys = answers("/v1/withdrawals", () => HttpResponse.error(), paidOut);
      await lose();
      await loadLeftBehind();
      await press("Send the same withdrawal again");
      expect(await leftBehind()).toBeInTheDocument();
      expect(keys).toHaveLength(1);

      await load();
      await press("Send the same withdrawal again");
      expect(await screen.findByText(/This is the withdrawal you sent before/)).toBeInTheDocument();
      expect(keys).toEqual([keys[0], keys[0]]);
    });

    it("is not listed when it never went out", async () => {
      const keys = answers("/v1/withdrawals", paidOut);
      await loadLeftBehind();
      await send("Withdraw", "20");
      expect(await leftBehind()).toBeInTheDocument();
      expect(keys).toEqual([]);
      await load();
      expect(screen.queryByText(notice)).not.toBeInTheDocument();
    });
  });

  it("leaves out what no withdrawal here has sent", async () => {
    answers("/v1/withdrawals", () => HttpResponse.error());
    await lose();
    const name = Object.keys(sessionStorage).find((key) => key.endsWith(".withdraw"))!;
    const [kept] = JSON.parse(sessionStorage.getItem(name)!) as object[];
    sessionStorage.setItem(name, JSON.stringify(["withdraw:0", "withdraw:1000001", "withdraw:2.5", "deposit:20"].map((signature) => ({ ...kept, signature }))));
    await load();
    expect(screen.queryByText(/It is not known yet/)).not.toBeInTheDocument();
  });
});
