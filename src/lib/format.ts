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

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Midnight that starts a moment's day in the reader's zone. */
const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);

const relative = (amount: number, unit: Intl.RelativeTimeFormatUnit, numeric: "auto" | "always" = "auto"): string =>
  new Intl.RelativeTimeFormat("en", { numeric }).format(amount, unit);

/**
 * How far a moment is from now, in the largest unit that fits: "in 3 days", "2 hours ago", "tomorrow". Each amount is
 * rounded before the unit is chosen, so 59.7 minutes read "in 1 hour", never "in 60 minutes". From a day on it counts
 * calendar days in the reader's zone: Wednesday 23:00 to Friday 08:00 is 33 hours but "in 2 days", not "tomorrow".
 */
export function formatRelative(value: string, now: number = Date.now()): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  const span = time - now;
  const seconds = Math.round(span / SECOND);
  if (Math.abs(seconds) < 60) return relative(seconds, "second");
  const minutes = Math.round(span / MINUTE);
  if (Math.abs(minutes) < 60) return relative(minutes, "minute");
  const hours = Math.round(span / HOUR);
  if (Math.abs(hours) < 24) return relative(hours, "hour");
  // Rounded, since a day with a daylight saving change has 23 or 25 hours.
  const days = Math.round((startOfDay(time) - startOfDay(now)) / DAY);
  if (Math.abs(days) < 7) return relative(days, "day");
  // "next week" or "last month" would name a calendar week or month that the count of days may not fall in.
  if (Math.abs(days) < 30) return relative(Math.round(days / 7), "week", "always");
  const months = Math.round(days / 30.44);
  if (Math.abs(months) < 12) return relative(months, "month", "always");
  return relative(Math.sign(days) * Math.max(1, Math.round(Math.abs(days) / 365.25)), "year", "always");
}

/** "Ana Novak" as "AN", for an avatar; one letter for one word. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => Array.from(word ?? "")[0]?.toUpperCase() ?? "").join("") || "?";
}
