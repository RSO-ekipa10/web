import { describe, expect, it, vi } from "vitest";
import { isFinalDeposit, isFinalWithdrawal, PENDING_DEPOSIT_KEY, recallDeposit, rememberDeposit } from "../src/api/payments";
import { formatAmount, formatCredits, formatDateTime, formatEuro, initialsOf } from "../src/lib/format";
import { isSafeCheckoutUrl } from "../src/lib/navigation";
import { parseWholeNumber } from "../src/lib/numbers";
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

  it("make initials for an avatar", () => {
    expect(initialsOf("Ana Novak")).toBe("AN");
    expect(initialsOf("  ana  maria novak ")).toBe("AN");
    expect(initialsOf("Platform")).toBe("P");
    expect(initialsOf("Željko")).toBe("Ž");
    expect(initialsOf("")).toBe("?");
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
