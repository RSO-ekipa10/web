import { describe, expect, it } from "vitest";
import { formatPrice, formatPriceChange, formatPriceLimit, formatShares, formatStartingPrice, maxAveragePriceFor, minProceedsFor, noPriceFor, noStartingPrice, parseShares, parseStartingPrice, sharesText, startingPriceMicro, valueAtPrice } from "../src/lib/units";

describe("starting prices", () => {
  it.each([
    ["0.35", 0.35],
    [".35", 0.35],
    ["0.5", 0.5],
    [" 0.01 ", 0.01],
    ["0.99", 0.99],
    ["0.29", 0.29],
  ])("reads %j as %d", (text, price) => {
    expect(parseStartingPrice(text)).toBe(price);
  });

  it.each(["", "0", "1", "0.00", "1.00", "0.999", "0,35", "35", "-0.35", "abc"])("refuses %j", (text) => {
    expect(parseStartingPrice(text)).toBeNull();
  });

  it("prints two decimals and gives NO the rest of one credit", () => {
    expect(formatStartingPrice(0.5)).toBe("0.50");
    expect(formatStartingPrice(0.29)).toBe("0.29");
    expect(noStartingPrice(0.29)).toBe(0.71);
    expect(noStartingPrice(0.5)).toBe(0.5);
    expect(startingPriceMicro(0.29)).toBe(290_000);
  });
});

describe("prices and shares", () => {
  it.each([
    [580_000, 620_000, "+0.04"],
    [620_000, 520_000, "-0.10"],
    [500_000, 500_000, "0.00"],
    // 0.50 and 0.51 as printed, although only 0.002 apart.
    [504_000, 506_000, "+0.01"],
  ])("prints the change from %d to %d as %s", (from, to, text) => {
    expect(formatPriceChange(from, to)).toBe(text);
  });

  it.each([
    [48_950_000, 620_000, 30_349_000],
    [1, 990_000, 0],
    [3_000_000, 0, 0],
    // 9,007,199,254 shares and a part: multiplied as they are, the micro-units would lose their last digits.
    [9_007_199_254_740_991, 999_999, 9_007_190_247_541_736],
  ])("values %d micro-shares at %d as %d, rounded down", (shares, price, value) => {
    expect(valueAtPrice(shares, price)).toBe(value);
  });

  it("prints a price with two decimals, half a cent rounding up", () => {
    expect(formatPrice(612_870)).toBe("0.61");
    expect(formatPrice(615_000)).toBe("0.62");
    expect(formatPrice(10_000)).toBe("0.01");
    expect(formatPrice(1_000_000)).toBe("1.00");
  });

  it("gives NO the rest of one credit, as the prices are printed", () => {
    expect(noPriceFor(620_000)).toBe(380_000);
    // YES prints as 0.62, so NO is 0.38, not the 0.39 its own half cent would round to.
    expect(noPriceFor(615_000)).toBe(380_000);
    expect(noPriceFor(1_000_000)).toBe(0);
  });

  it("prints a price limit with four decimals, rounded down, so it never promises more than the limit sent", () => {
    // A limit of 0.548138 refused an average of 0.552544; with two decimals both would read 0.55.
    expect(formatPriceLimit(548_138)).toBe("0.5481");
    expect(formatPrice(552_544)).toBe("0.55");
    expect(formatPriceLimit(618_999)).toBe("0.6189");
    expect(formatPriceLimit(999_999)).toBe("0.9999");
    expect(formatPriceLimit(10_000)).toBe("0.0100");
  });

  it("prints shares rounded down, so never more than is held", () => {
    expect(formatShares(48_959_999)).toBe("48.95");
    expect(formatShares(0)).toBe("0.00");
    expect(formatShares(1_234_567_000_000)).toBe("1,234,567.00");
  });

  it("sets the price limit one percent above the quote, rounded up and below one credit", () => {
    expect(maxAveragePriceFor(612_870)).toBe(618_999);
    expect(maxAveragePriceFor(640_000)).toBe(646_400);
    expect(maxAveragePriceFor(995_000)).toBe(999_999);
  });

  it("sets the least a sale may bring one percent below the quote, rounded down and never nothing", () => {
    expect(minProceedsFor(6_800_000)).toBe(6_732_000);
    expect(minProceedsFor(6_800_001)).toBe(6_732_000);
    expect(minProceedsFor(1)).toBe(1);
  });

  it.each([
    ["12", 12_000_000],
    ["12.5", 12_500_000],
    [" .5 ", 500_000],
    ["131.578947", 131_578_947],
    ["0.000001", 1],
  ])("reads %j as shares", (text, micro) => {
    expect(parseShares(text)).toBe(micro);
  });

  it.each(["", ".", "0", "0.0", "1.", "1.2345678", "-1", "1e3", "1,5", "abc", "99999999999999"])("refuses %j as shares", (text) => {
    expect(parseShares(text)).toBeNull();
  });

  it("writes shares so that none is lost when they are read back", () => {
    expect(sharesText(131_578_947)).toBe("131.578947");
    expect(sharesText(48_950_000)).toBe("48.95");
    expect(sharesText(12_000_000)).toBe("12");
    expect(sharesText(1)).toBe("0.000001");
  });
});
