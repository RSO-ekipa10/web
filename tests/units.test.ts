import { describe, expect, it } from "vitest";
import { formatStartingPrice, noStartingPrice, parseStartingPrice } from "../src/lib/units";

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
  });
});
