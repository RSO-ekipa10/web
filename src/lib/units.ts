/**
 * Prices. Trading counts money and shares in micro-units (1 credit = 1 share = 1,000,000) and a price in microcredits
 * per share (550000 is 0.55); markets keeps a market's starting price as a decimal with two places. A price is computed
 * from whole cents or micro-units, never by floating point arithmetic.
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
