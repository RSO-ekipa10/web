import { Link } from "react-router";
import type { Market } from "../../api/markets";
import { formatPrice, noPriceFor } from "../../lib/units";
import { marketStatusText, tradingEnded } from "./wording";

type StatusOf = Pick<Market, "status" | "outcome" | "closeTime">;

/** The classes of a status pill; a resolved market takes the colour of its outcome, one past its close time looks closed. */
export function marketStatusClass(market: StatusOf, now: number = Date.now()): string {
  if (tradingEnded(market, now)) return "pill pill-ended";
  const outcome = market.status === "resolved" && market.outcome ? ` pill-${market.outcome.toLowerCase()}` : "";
  return `pill pill-${market.status}${outcome}`;
}

export function MarketStatusPill({ market }: { market: StatusOf }) {
  return <span className={marketStatusClass(market)}>{marketStatusText(market)}</span>;
}

/** The market's page; the id stands in for a question that is not known. */
export function MarketLink({ marketId, question }: { marketId: string; question: string | null }) {
  return (
    <Link className="market-link" to={`/markets/${marketId}`}>
      {question ?? <code>{marketId}</code>}
    </Link>
  );
}

/**
 * YES against NO as a split bar. The figures near it say the same in words, so screen readers skip it. An SVG, because the policy allows no inline style for a width.
 */
export function OddsBar({ yesMicro, caption }: { yesMicro: number; caption: string }) {
  const yes = yesMicro / 10_000;
  return (
    <div className="odds" aria-hidden="true">
      <div className="odds-labels">
        <span className="odds-yes">YES {formatPrice(yesMicro)}</span>
        <span className="odds-caption">{caption}</span>
        <span className="odds-no">NO {formatPrice(noPriceFor(yesMicro))}</span>
      </div>
      <svg className="odds-bar" viewBox="0 0 100 10" preserveAspectRatio="none" focusable="false">
        <rect className="odds-bar-yes" width={yes} height="10" />
        <rect className="odds-bar-no" x={yes} width={100 - yes} height="10" />
      </svg>
    </div>
  );
}
