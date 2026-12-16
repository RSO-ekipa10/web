/** The wait a Retry-After asks for, in words: "about 30 seconds", "about 2 minutes". */
export function describeWait(seconds: number): string {
  const whole = Math.max(1, Math.ceil(seconds));
  if (whole < 120) return `about ${whole} ${whole === 1 ? "second" : "seconds"}`;
  return `about ${Math.ceil(whole / 60)} minutes`;
}

/** "1,250 credits". */
export function formatCredits(amount: number): string {
  return `${amount.toLocaleString("en-US")} ${amount === 1 ? "credit" : "credits"}`;
}

/** The same amount in euros: a credit is a euro cent, so 1,250 credits are "EUR 12.50". */
export function formatEuro(amount: number): string {
  return `EUR ${(amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "1,250 credits (EUR 12.50)": an amount always shows both. */
export function formatAmount(amount: number): string {
  return `${formatCredits(amount)} (${formatEuro(amount)})`;
}

/** A moment in the reader's own time zone and language, e.g. "11 Nov 2026, 14:05". */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const MICRO = 1_000_000;

/**
 * Micro-units (trading counts 1 credit or 1 share as 1,000,000) as a decimal, exactly: integer arithmetic only, since
 * a float would print 0.30000000000000004. Up to 6 decimals, trailing zeros dropped: 12,500,000 -> "12.5".
 */
export function formatMicro(micro: number): string {
  const sign = micro < 0 ? "-" : "";
  const value = Math.abs(micro);
  const fraction = value % MICRO;
  const whole = (value - fraction) / MICRO;
  const decimals = fraction === 0 ? "" : `.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
  return `${sign}${whole.toLocaleString("en-US")}${decimals}`;
}

/** A balance in micro-credits: "1,250.5 credits (EUR 12.50)"; the euros of the whole credits, rounded down. */
export function formatMicroCredits(micro: number): string {
  const wholeCredits = (micro - (micro % MICRO)) / MICRO;
  return `${formatMicro(micro)} ${micro === MICRO ? "credit" : "credits"} (${formatEuro(wholeCredits)})`;
}

/** "Ana Novak" as "AN", for an avatar; one letter for one word. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => Array.from(word ?? "")[0]?.toUpperCase() ?? "").join("") || "?";
}
