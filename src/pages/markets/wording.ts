import type { Market, MarketStatus, Outcome } from "../../api/markets";
import { formatPrice } from "../../lib/units";

export const MARKET_STATUS_LABELS: Readonly<Record<MarketStatus, string>> = {
  draft: "Draft",
  opening: "Opening",
  open: "Open",
  closed: "Closed",
  resolved: "Resolved",
};

export const TRADING_ENDED_LABEL = "Trading ended";

/**
 * An open market past its close time: trading refuses quotes and buys from then on, while markets keeps it "open" until
 * its next look for such markets (every 15 s unless set otherwise; it can be switched off) or an admin closes it. Takes
 * trading's statuses too, whose close time may not be known yet.
 */
export function tradingEnded(market: { status: string | null; closeTime: string | null }, now: number = Date.now()): boolean {
  return market.status === "open" && market.closeTime !== null && Date.parse(market.closeTime) <= now;
}

/** A draft past its close time: markets opens it no more, and nothing in a draft can be changed. */
export function openedTooLate(market: Pick<Market, "status" | "closeTime">, now: number = Date.now()): boolean {
  return market.status === "draft" && Date.parse(market.closeTime) <= now;
}

/** "Open", "Trading ended" once the close time has passed, or "Resolved: YES" once the outcome is known. */
export function marketStatusText(market: Pick<Market, "status" | "outcome" | "closeTime">, now: number = Date.now()): string {
  if (tradingEnded(market, now)) return TRADING_ENDED_LABEL;
  const label = MARKET_STATUS_LABELS[market.status];
  return market.status === "resolved" && market.outcome ? `${label}: ${market.outcome}` : label;
}

/**
 * The YES price in a list. An invalid market gives back what was paid: the price market-data has for it is its last
 * trade's, not what a share paid.
 */
export const priceText = (outcome: Outcome | null, priceYesMicro: number): string => (outcome === "INVALID" ? "-" : formatPrice(priceYesMicro));
