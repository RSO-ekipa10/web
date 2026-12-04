/**
 * The text of a number field as a whole number from min to max, or null. Number() alone would let "", "2.5", "1e2" and
 * " 0x10" through, and parseInt would read "7x" as 7, so only plain digits count.
 */
export function parseWholeNumber(text: string, min: number, max: number): number | null {
  const digits = text.trim();
  if (!/^[0-9]+$/.test(digits)) return null;
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}
