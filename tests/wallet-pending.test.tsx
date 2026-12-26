import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { goToExternal } from "../src/lib/navigation";
import { API_BASE, contractHandler, reply } from "./support/contract";
import { CHECKOUT_URL, deposit, portfolio, quietHandlers, traderOidc, withdrawal } from "./support/fixtures";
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
