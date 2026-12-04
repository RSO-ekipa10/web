import { describe, expect, it } from "vitest";
import { formatAmount, formatCredits, formatDateTime, formatEuro } from "../src/lib/format";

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
