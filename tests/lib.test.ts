import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/errors";
import { isFinalDeposit, isFinalWithdrawal, PENDING_DEPOSIT_KEY, recallDeposit, rememberDeposit } from "../src/api/payments";
import { formatAmount, formatCredits, formatDateTime, formatEuro, formatRelative, initialsOf } from "../src/lib/format";
import { isUuid } from "../src/lib/ids";
import { useIdempotencyKey } from "../src/lib/use-idempotency-key";
import { usePolling } from "../src/lib/use-polling";
import { localFieldMoment, localFieldValue } from "../src/lib/local-time";
import { isSafeCheckoutUrl } from "../src/lib/navigation";
import { parseWholeNumber } from "../src/lib/numbers";
import { pathAfterSwitch } from "../src/organizations/return-path";
import { marketStatusText, tradingEnded } from "../src/pages/markets/wording";
import { depositFailureText } from "../src/pages/wallet/wording";
import { deposit, withdrawal } from "./support/fixtures";

describe("whole numbers of a form field", () => {
  it.each<[string, number | null]>([
    ["7", 7],
    [" 10 ", 10],
    ["1", 1],
    ["0", null],
    ["11", null],
    ["", null],
    ["   ", null],
    ["2.5", null],
    ["1e1", null],
    ["-3", null],
    ["+3", null],
    ["7x", null],
    ["0x10", null],
  ])("reads %j from 1 to 10 as %j", (text, expected) => {
    expect(parseWholeNumber(text, 1, 10)).toBe(expected);
  });

  it("refuses digits beyond the safe integers even when the range allows them", () => {
    expect(parseWholeNumber("99999999999999999999", 1, Number.MAX_VALUE)).toBeNull();
  });
});

describe("amounts and moments", () => {
  it("show credits and the same amount in euros (a credit is a euro cent)", () => {
    expect(formatCredits(1)).toBe("1 credit");
    expect(formatCredits(1250)).toBe("1,250 credits");
    expect(formatEuro(1250)).toBe("EUR 12.50");
    expect(formatEuro(5)).toBe("EUR 0.05");
    expect(formatEuro(1_000_000)).toBe("EUR 10,000.00");
    expect(formatAmount(1250)).toBe("1,250 credits (EUR 12.50)");
  });

  it("show a moment, and leave one that cannot be read as it is", () => {
    expect(formatDateTime("2026-11-11T10:00:00Z")).toMatch(/2026/);
    expect(formatDateTime("not a date")).toBe("not a date");
  });

  // Days count by the calendar in the reader's zone, so the moments are made in local time: the test holds in any zone.
  const local = (month: number, day: number, hour: number, minute = 0, second = 0, year = 2026) => new Date(year, month - 1, day, hour, minute, second);
  const iso = (...at: Parameters<typeof local>) => local(...at).toISOString();

  it("say how far a moment is from now in the largest unit that fits", () => {
    const now = local(12, 14, 12).getTime();
    expect(formatRelative(iso(12, 14, 12), now)).toBe("now");
    expect(formatRelative(iso(12, 14, 12, 0, 20), now)).toBe("in 20 seconds");
    expect(formatRelative(iso(12, 14, 12, 12), now)).toBe("in 12 minutes");
    expect(formatRelative(iso(12, 14, 9), now)).toBe("3 hours ago");
    expect(formatRelative(iso(12, 15, 12), now)).toBe("tomorrow");
    expect(formatRelative(iso(12, 12, 12), now)).toBe("2 days ago");
    expect(formatRelative(iso(12, 17, 8), now)).toBe("in 3 days");
    expect(formatRelative(iso(12, 23, 12), now)).toBe("in 1 week");
    expect(formatRelative(iso(1, 11, 12, 0, 0, 2027), now)).toBe("in 4 weeks");
    expect(formatRelative(iso(3, 14, 12, 0, 0, 2027), now)).toBe("in 3 months");
    expect(formatRelative(iso(12, 14, 12, 0, 0, 2028), now)).toBe("in 2 years");
    expect(formatRelative("not a date", now)).toBe("not a date");
  });

  it("name tomorrow and the days after by the calendar, not by blocks of 24 hours", () => {
    // Wednesday 23:00 to Friday 08:00 is 33 hours, but two days on.
    expect(formatRelative(iso(12, 18, 8), local(12, 16, 23).getTime())).toBe("in 2 days");
    // Wednesday 00:30 to Thursday 23:30 is 47 hours, but tomorrow.
    expect(formatRelative(iso(12, 17, 23, 30), local(12, 16, 0, 30).getTime())).toBe("tomorrow");
    expect(formatRelative(iso(12, 15, 23, 30), local(12, 17, 0, 30).getTime())).toBe("2 days ago");
    expect(formatRelative(iso(12, 16, 1), local(12, 15, 23).getTime())).toBe("in 2 hours");
  });

  it("round before choosing the unit, so an amount never reaches the next unit's size", () => {
    const now = local(12, 16, 12).getTime();
    expect(formatRelative(iso(12, 16, 12, 59, 40), now)).toBe("in 1 hour");
    expect(formatRelative(new Date(now + 59_600).toISOString(), now)).toBe("in 1 minute");
    expect(formatRelative(iso(12, 17, 11, 40), now)).toBe("tomorrow");
    expect(formatRelative(iso(12, 16, 11, 0, 31), now)).toBe("59 minutes ago");
    expect(formatRelative(iso(12, 30, 12), now)).toBe("in 2 weeks");
    expect(formatRelative(iso(12, 10, 12, 0, 0, 2027), now)).toBe("in 1 year");
  });

  it("make initials for an avatar", () => {
    expect(initialsOf("Ana Novak")).toBe("AN");
    expect(initialsOf("  ana  maria novak ")).toBe("AN");
    expect(initialsOf("Platform")).toBe("P");
    expect(initialsOf("Željko")).toBe("Ž");
    expect(initialsOf("")).toBe("?");
  });
});

describe("a datetime-local field", () => {
  it("holds a moment as the browser's local time, to the minute", () => {
    expect(localFieldValue(new Date(2027, 0, 5, 9, 7, 45))).toBe("2027-01-05T09:07");
    expect(localFieldMoment("2027-01-05T09:07")).toEqual(new Date(2027, 0, 5, 9, 7));
  });

  it("gives no moment for an empty, half-typed or impossible value", () => {
    expect(localFieldMoment("")).toBeNull();
    expect(localFieldMoment("2027-01-15")).toBeNull();
    expect(localFieldMoment("2027-01-15T12:00:30")).toBeNull();
    expect(localFieldMoment("2027-13-45T99:99")).toBeNull();
  });
});

describe("a market past its close time", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");

  it("counts an open market as ended from its close time on", () => {
    expect(tradingEnded({ status: "open", closeTime: "2026-12-14T12:00:00Z" }, now)).toBe(true);
    expect(tradingEnded({ status: "open", closeTime: "2026-12-14T12:00:01Z" }, now)).toBe(false);
    expect(tradingEnded({ status: "closed", closeTime: "2026-12-01T12:00:00Z" }, now)).toBe(false);
    expect(tradingEnded({ status: "open", closeTime: null }, now)).toBe(false);
  });

  it("names it apart from an open one", () => {
    expect(marketStatusText({ status: "open", outcome: null, closeTime: "2026-12-01T12:00:00Z" }, now)).toBe("Trading ended");
    expect(marketStatusText({ status: "open", outcome: null, closeTime: "2026-12-20T12:00:00Z" }, now)).toBe("Open");
    expect(marketStatusText({ status: "resolved", outcome: "YES", closeTime: "2026-12-01T12:00:00Z" }, now)).toBe("Resolved: YES");
    expect(marketStatusText({ status: "resolved", outcome: "INVALID", closeTime: "2026-12-01T12:00:00Z" }, now)).toBe("Resolved: INVALID");
  });
});

describe("payment page addresses", () => {
  it.each<[string, boolean]>([
    ["https://checkout.example.test/session/1", true],
    ["http://localhost:8000/checkout/1", true],
    ["javascript:alert(1)", false],
    ["data:text/html,<p>pay</p>", false],
    ["ftp://files.example.test/pay", false],
    ["/checkout/1", false],
    ["", false],
  ])("%j may be opened: %s", (address, safe) => {
    expect(isSafeCheckoutUrl(address)).toBe(safe);
  });
});

describe("ids and addresses", () => {
  it("tell a UUID from a cut-off or mistyped id", () => {
    expect(isUuid("01a26a69-2efe-7383-b628-b1be3d4091ac")).toBe(true);
    expect(isUuid("3F2C1D3E-8A7B-4C1D-9E2F-5A6B7C8D9E0F")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("01a26a69-2efe-7383-b628-b1be3d4091a")).toBe(false);
    expect(isUuid(" 01a26a69-2efe-7383-b628-b1be3d4091ac")).toBe(false);
    expect(isUuid("")).toBe(false);
  });

  it("send a switch of organization from a page of the old one to its list, and any other page back to itself", () => {
    const config = { depositSuccessPath: "/deposits/success", depositCancelPath: "/deposits/cancelled" };
    expect(pathAfterSwitch("/markets/01a26a69-2efe-7383-b628-b1be3d4091ac", "", config)).toBe("/markets");
    expect(pathAfterSwitch("/deposits/success", "?session_id=cs_1", config)).toBe("/wallet");
    expect(pathAfterSwitch("/deposits/cancelled", "", config)).toBe("/wallet");
    expect(pathAfterSwitch("/markets", "", config)).toBe("/markets");
    expect(pathAfterSwitch("/wallet", "?tab=withdraw", config)).toBe("/wallet?tab=withdraw");
    expect(pathAfterSwitch("/profile", "", config)).toBe("/profile");
  });
});

describe("reading until a value is final", () => {
  /** A first read that fails with this status, then the final value; polled for ten intervals. */
  async function pollThrough(status: number) {
    vi.useFakeTimers();
    const load = vi.fn<() => Promise<string>>().mockResolvedValue("done").mockRejectedValueOnce(new ApiError({ status, type: "about:blank", title: "x" }));
    // Both stay the same functions: a new one starts the polling over.
    const isDone = (value: string) => value === "done";
    const { result } = renderHook(() => usePolling({ load, isDone, intervalMs: 1000, maxAttempts: 5 }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    return { reads: load.mock.calls.length, data: result.current.data, failed: result.current.error !== null };
  }

  it.each([0, 429, 502, 503, 504])("goes on after a %i", async (status) => {
    expect(await pollThrough(status)).toEqual({ reads: 2, data: "done", failed: false });
  });

  it.each([403, 404, 500])("stops at a %i", async (status) => {
    expect(await pollThrough(status)).toEqual({ reads: 1, data: null, failed: true });
  });
});

describe("the key of an attempt", () => {
  const failed = (status: number, code: string | null = null) => new ApiError({ status, code, type: "about:blank", title: "x" });
  /** The outcome done() reports for the answer, and whether the same request then keeps its key. */
  function after(...answers: unknown[]) {
    const { keyFor, done } = renderHook(() => useIdempotencyKey("test")).result.current;
    const first = keyFor("buy:30");
    let unknown = false;
    for (const answer of answers) {
      keyFor("buy:30");
      unknown = done(answer);
    }
    return { unknown, kept: keyFor("buy:30") === first };
  }

  it.each<[string, unknown, { unknown: boolean; kept: boolean }]>([
    ["a success", undefined, { unknown: false, kept: false }],
    ["a refusal", failed(409, "market_not_open"), { unknown: false, kept: false }],
    ["too many requests", failed(429), { unknown: false, kept: true }],
    ["a service that asks to come back", failed(503, "orders_paused"), { unknown: false, kept: true }],
    ["no answer", failed(0), { unknown: true, kept: true }],
    ["a database that went away", failed(503, "database_unavailable"), { unknown: true, kept: true }],
    ["an error that is no answer", new TypeError("x"), { unknown: true, kept: true }],
  ])("after %s", (_answer, error, expected) => {
    expect(after(error)).toEqual(expected);
  });

  it.each([
    failed(401, "unauthorized"),
    failed(403, "forbidden"),
    failed(403, "no_tenant"),
    failed(429),
    failed(429, "tenant_busy"),
    failed(503, "tenant_not_ready"),
    failed(503, "identity_provider_unavailable"),
  ])(
    "stays open when a repeat is refused before the first try was looked for ($status $code)",
    (refusal) => {
      expect(after(failed(504), refusal)).toEqual({ unknown: true, kept: true });
    },
  );

  it("is settled by a repeat that the service refuses after it found no first try", () => {
    expect(after(failed(504), failed(409, "insufficient_credits"))).toEqual({ unknown: false, kept: false });
    expect(after(failed(504), failed(503, "orders_paused"))).toEqual({ unknown: false, kept: true });
  });

  it("stays through any number of other requests", () => {
    const { keyFor, done } = renderHook(() => useIdempotencyKey("test")).result.current;
    const first = keyFor("buy:30");
    done(failed(504));
    for (let amount = 100; amount < 110; amount += 1) {
      expect(keyFor(`buy:${amount}`)).not.toBe(first);
      done(failed(504));
    }
    expect(keyFor("buy:30")).toBe(first);
  });
});

describe("deposits and withdrawals", () => {
  it("know which states are final: a failed payout is not, its refund is", () => {
    expect([deposit(), deposit({ status: "succeeded" }), deposit({ status: "failed" })].map(isFinalDeposit)).toEqual([false, true, true]);
    const statuses = ["requested", "debited", "failed", "paid_out", "rejected", "refunded"] as const;
    expect(statuses.map((status) => isFinalWithdrawal(withdrawal({ status })))).toEqual([false, false, false, true, true, true]);
  });

  it("keep the deposit id in the tab, and do without when the storage is blocked", () => {
    expect(recallDeposit()).toBeNull();
    rememberDeposit("d-1");
    expect(sessionStorage.getItem(PENDING_DEPOSIT_KEY)).toBe("d-1");
    expect(recallDeposit()).toBe("d-1");

    const blocked = () => {
      throw new DOMException("The storage is turned off", "SecurityError");
    };
    const spies = [vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked), vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked)];
    try {
      expect(() => rememberDeposit("d-2")).not.toThrow();
      expect(recallDeposit()).toBeNull();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("word a failed deposit that names no reason", () => {
    expect(depositFailureText(null)).toBe("The deposit failed and no money was taken.");
  });
});
