/**
 * An event type in words: "si.chance.markets.MarketOpened.v1" reads "Market opened". A type of another shape stays as it
 * is; the log also holds types this page has never heard of.
 */
export function eventTitle(type: string): string {
  const name = /^si\.chance\.[a-z0-9-]+\.([A-Z][A-Za-z0-9]*)\.v\d+$/.exec(type)?.[1];
  if (!name) return type;
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "1 entry", "1,204 entries". */
export function countEntries(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "entry" : "entries"}`;
}
