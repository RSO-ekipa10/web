import type { Market } from "../../api/markets";
import { formatStartingPrice, noStartingPrice } from "../../lib/units";
import { marketStatusText } from "./wording";

type StatusOf = Pick<Market, "status" | "outcome">;

/** The classes of a status pill; a resolved market takes the colour of its outcome. */
export function marketStatusClass(market: StatusOf): string {
  const outcome = market.status === "resolved" && market.outcome ? ` pill-${market.outcome.toLowerCase()}` : "";
  return `pill pill-${market.status}${outcome}`;
}

export function MarketStatusPill({ market }: { market: StatusOf }) {
  return <span className={marketStatusClass(market)}>{marketStatusText(market)}</span>;
}

/**
 * YES against NO at the starting price, as a split bar. The details list says the same in words, so screen readers skip
 * it. An SVG, because the policy allows no inline style for a width.
 */
export function OddsBar({ startingPrice }: { startingPrice: number }) {
  const yes = Math.round(startingPrice * 100);
  return (
    <div className="odds" aria-hidden="true">
      <div className="odds-labels">
        <span className="odds-yes">YES {formatStartingPrice(startingPrice)}</span>
        <span className="odds-caption">Starting price</span>
        <span className="odds-no">NO {formatStartingPrice(noStartingPrice(startingPrice))}</span>
      </div>
      <svg className="odds-bar" viewBox="0 0 100 10" preserveAspectRatio="none" focusable="false">
        <rect className="odds-bar-yes" width={yes} height="10" />
        <rect className="odds-bar-no" x={yes} width={100 - yes} height="10" />
      </svg>
    </div>
  );
}
