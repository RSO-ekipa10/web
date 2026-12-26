/**
 * Prices and shares. Trading counts money and shares in micro-units (1 credit = 1 share = 1,000,000) and a price in
 * microcredits per share (550000 is 0.55); markets keeps a market's starting price as a decimal with two places. A price
 * is computed from whole cents or micro-units, never by floating point arithmetic.
 */

/** "0.35", ".35" or "0.5" as 0.35 or 0.5: a YES price between 0.01 and 0.99 with at most two decimals; null for anything else. */
export function parseStartingPrice(text: string): number | null {
  const match = /^0?\.(\d{1,2})$/.exec(text.trim());
  if (!match?.[1]) return null;
  const cents = Number(match[1].padEnd(2, "0"));
  // cents / 100 is the very double markets checks the price against.
  return cents >= 1 && cents <= 99 ? cents / 100 : null;
}

/** 0.35 as "0.35". */
export function formatStartingPrice(price: number): string {
  return (Math.round(price * 100) / 100).toFixed(2);
}

/** What NO starts at when YES starts at `price`, from whole cents. */
export function noStartingPrice(price: number): number {
  return (100 - Math.round(price * 100)) / 100;
}

/** A starting price in microcredits per share, from whole cents. */
export function startingPriceMicro(price: number): number {
  return Math.round(price * 100) * 10_000;
}

/** How far above the quoted average price a buy may still fill, when the offers moved after the quote. */
export const PRICE_TOLERANCE_PERCENT = 1;
// The highest limit trading takes: a share never costs a whole credit.
const HIGHEST_PRICE_MICRO = 999_999;

/** The price limit of a buy quoted at `averageMicro`: one percent above, rounded up, within the market's grid. */
export function maxAveragePriceFor(averageMicro: number): number {
  return Math.min(HIGHEST_PRICE_MICRO, Math.ceil((averageMicro * (100 + PRICE_TOLERANCE_PERCENT)) / 100));
}

/** A price in microcredits per share as "0.61", half a cent rounding up. */
export function formatPrice(micro: number): string {
  const cents = Math.floor((micro + 5_000) / 10_000);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** From one price to another as "+0.04", "-0.10" or "0.00": the difference of the two as they are printed. */
export function formatPriceChange(fromMicro: number, toMicro: number): string {
  const cents = Math.floor((toMicro + 5_000) / 10_000) - Math.floor((fromMicro + 5_000) / 10_000);
  const sign = cents > 0 ? "+" : cents < 0 ? "-" : "";
  return `${sign}${formatPrice(Math.abs(cents) * 10_000)}`;
}

/** What NO costs when YES costs `yesMicro`, from the price as it is printed: the two shown together make one credit. */
export function noPriceFor(yesMicro: number): number {
  return 1_000_000 - Math.floor((yesMicro + 5_000) / 10_000) * 10_000;
}

/**
 * A price limit as "0.6189": four decimals, rounded down, so the limit shown is never above the one sent. With two,
 * a limit of 0.548138 and a refused average of 0.552544 would both read 0.55.
 */
export function formatPriceLimit(micro: number): string {
  const tenThousandths = Math.floor(micro / 100);
  return `${Math.floor(tenThousandths / 10_000)}.${String(tenThousandths % 10_000).padStart(4, "0")}`;
}

/** Shares in micro-units with two decimals, rounded down, so what is shown is never more than what is held: "48.95". */
export function formatShares(micro: number): string {
  const hundredths = Math.floor(micro / 10_000);
  return `${Math.floor(hundredths / 100).toLocaleString("en-US")}.${String(hundredths % 100).padStart(2, "0")}`;
}

/**
 * What shares are worth at a price, in microcredits, rounded down. Whole shares and the rest apart: the product of two
 * micro-units would leave the exact integers from about 9,000 shares on.
 */
export function valueAtPrice(sharesMicro: number, priceMicro: number): number {
  const rest = sharesMicro % 1_000_000;
  return ((sharesMicro - rest) / 1_000_000) * priceMicro + Math.floor((rest * priceMicro) / 1_000_000);
}

/** "12", "12.5" or ".5" shares in micro-units, more than none and with at most six decimals; null for anything else. */
export function parseShares(text: string): number | null {
  const match = /^(\d*)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return null;
  const micro = Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(6, "0"));
  return micro > 0 && Number.isSafeInteger(micro) ? micro : null;
}

/** Every micro-share as text that parseShares reads back: 131,578,947 is "131.578947", 48,950,000 is "48.95". */
export function sharesText(micro: number): string {
  const fraction = micro % 1_000_000;
  const whole = String((micro - fraction) / 1_000_000);
  return fraction === 0 ? whole : `${whole}.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
}

/** The least a sale quoted at `proceedsMicro` may bring: one percent below, rounded down, and never nothing. */
export function minProceedsFor(proceedsMicro: number): number {
  return Math.max(1, proceedsMicro - Math.ceil((proceedsMicro * PRICE_TOLERANCE_PERCENT) / 100));
}
