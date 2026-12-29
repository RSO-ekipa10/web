/** The wait a Retry-After asks for, in words: "about 30 seconds", "about 2 minutes", "about 16 hours". */
export function describeWait(seconds: number): string {
  const whole = Math.max(1, Math.ceil(seconds));
  if (whole < 120) return `about ${whole} ${whole === 1 ? "second" : "seconds"}`;
  if (whole <= 2 * 3600) return `about ${Math.ceil(whole / 60)} minutes`;
  // A limit that counts a day can ask for one.
  return `about ${Math.ceil(whole / 3600)} hours`;
}

/** "1,250 credits". */
export function formatCredits(amount: number): string {
  return `${amount.toLocaleString("en-US")} ${amount === 1 ? "credit" : "credits"}`;
}

/** An amount in hundredths of a currency: 1,250 and "USD" are "USD 12.50". */
export function formatMoney(currency: string, hundredths: number): string {
  return `${currency} ${(hundredths / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The same amount in euros: a credit is a euro cent, so 1,250 credits are "EUR 12.50". */
export const formatEuro = (amount: number): string => formatMoney("EUR", amount);

/** "1,250 credits (EUR 12.50)": an amount always shows both. */
export function formatAmount(amount: number): string {
  return `${formatCredits(amount)} (${formatEuro(amount)})`;
}

/** A moment in the reader's own time zone and language, e.g. "11 Nov 2026, 14:05". */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** The day of something that belongs to a day and not to a moment, e.g. "11 Nov 2026": its UTC day, the same for every reader. */
export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

const MICRO = 1_000_000;
const HUNDREDTH = 10_000;

/**
 * Micro-units (trading counts 1 credit or 1 share as 1,000,000) with two decimals, rounded toward zero so nothing shows
 * more than is held: 9,840,335,694 -> "9,840.33", -2,250,000 -> "-2.25". Remainders only, no float division, so the
 * rounding stays exact up to Number.MAX_SAFE_INTEGER.
 */
export function formatMicro(micro: number): string {
  const value = Math.abs(micro);
  const fraction = value % MICRO;
  const whole = (value - fraction) / MICRO;
  const hundredths = (fraction - (fraction % HUNDREDTH)) / HUNDREDTH;
  // Less than a hundredth below zero prints as 0.00, without a sign.
  const sign = micro < 0 && (whole > 0 || hundredths > 0) ? "-" : "";
  return `${sign}${whole.toLocaleString("en-US")}.${String(hundredths).padStart(2, "0")}`;
}

/** A balance in micro-credits: "1,250.50 credits (EUR 12.50)"; the euros of the whole credits, rounded down. */
export function formatMicroCredits(micro: number): string {
  const wholeCredits = (micro - (micro % MICRO)) / MICRO;
  return `${formatMicro(micro)} credits (${formatEuro(wholeCredits)})`;
}

/** Whole credits printed like a balance, "9,840.00 credits (EUR 98.40)", for a figure shown next to one. */
export function formatCreditsLikeBalance(credits: number): string {
  return formatMicroCredits(credits * MICRO);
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
