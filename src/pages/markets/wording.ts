import type { Market, MarketStatus } from "../../api/markets";

export const MARKET_STATUS_LABELS: Readonly<Record<MarketStatus, string>> = {
  draft: "Draft",
  opening: "Opening",
  open: "Open",
  closed: "Closed",
  resolved: "Resolved",
};

/** "Open", or "Resolved: YES" once the outcome is known. */
export function marketStatusText(market: Pick<Market, "status" | "outcome">): string {
  const label = MARKET_STATUS_LABELS[market.status];
  return market.status === "resolved" && market.outcome ? `${label}: ${market.outcome}` : label;
}
