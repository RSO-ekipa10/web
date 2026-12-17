// A datetime-local field has no zone: its value means the browser's local time, to the minute.

const pad = (value: number) => String(value).padStart(2, "0");

/** The field's value for a moment: "2026-12-31T12:00". */
export function localFieldValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The moment a whole field value means; null for an empty, half-typed or impossible one. */
export function localFieldMoment(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
