/**
 * A random version 4 UUID. crypto.randomUUID needs a secure context; getRandomValues does not, so the ids also work on a
 * page served over plain http during development.
 */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** One key per attempt: made when the user starts an action and sent with every repeat of that attempt. */
export function newIdempotencyKey(): string {
  return randomId();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value has the form of a UUID, as the services' ids have: a hand-typed or cut-off link fails here. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
