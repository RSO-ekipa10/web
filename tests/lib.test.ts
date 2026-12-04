import { describe, expect, it } from "vitest";
import { formatAmount, formatCredits, formatDateTime, formatEuro } from "../src/lib/format";
import { parseWholeNumber } from "../src/lib/numbers";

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
});
