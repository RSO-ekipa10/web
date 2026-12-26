import { useRef, useState } from "react";
import { HISTORY_INTERVALS } from "../../api/market-data";
import type { HistoryInterval, PricedMarket } from "../../api/market-data";
import type { MarketStatus } from "../../api/markets";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatMicroCredits } from "../../lib/format";
import { formatPrice, noPriceFor } from "../../lib/units";
import { OddsBar } from "./MarketVisuals";
import { PriceChart } from "./PriceChart";
import { isBehind, isUpdating, usePrice } from "./use-price";

const INTERVAL_LABELS: Readonly<Record<HistoryInterval, string>> = {
  "1m": "1 minute",
  "5m": "5 minutes",
  "15m": "15 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  "1d": "1 day",
};

interface PricePanelProps {
  marketId: string;
  /** What the markets service says; a change is a reason to read the price again. */
  status: MarketStatus;
  /** The trader's newest trade here: the price and the chart wait until they include it. */
  afterSequence: number | undefined;
}

/** What an opened market trades at and how it got there. The rest of the page works without it. */
export function PricePanel({ marketId, status, afterSequence }: PricePanelProps) {
  const [interval, setInterval] = useState<HistoryInterval>("1h");
  const { price, error, loading, catchingUp, outdated, reload } = usePrice(marketId, interval, status, afterSequence);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button goes while the price is read, so the keyboard goes on from the heading.
  const retry = () => {
    reload();
    heading.current?.focus();
  };
  const early = afterSequence === undefined ? "Waiting for the market's first price..." : "Waiting for your trade to reach the chart...";
  const waiting = status === "open" ? early : "Waiting for the market's last price...";

  return (
    <section className="price-panel" aria-labelledby="price-heading" aria-busy={loading}>
      <div className="price-head">
        <h2 id="price-heading" ref={heading} tabIndex={-1}>Price</h2>
        <label htmlFor="price-interval">Interval</label>
        <select id="price-interval" value={interval} onChange={(event) => setInterval(event.target.value as HistoryInterval)}>
          {HISTORY_INTERVALS.map((value) => (
            <option key={value} value={value}>
              {INTERVAL_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      {price ? <Figures market={price.market} /> : null}
      {price?.history ? <PriceChart history={price.history} /> : null}
      {loading ? <StatusMessage>{catchingUp ? waiting : "Reading the price..."}</StatusMessage> : null}
      {error ? <Failure error={error} onRetry={retry} /> : null}
      {outdated ? (
        <div className="notice-box" role="status">
          <p>This is the price from before the market was {status}. The last one is not here yet; it usually comes a moment later.</p>
          <RetryButton onRetry={retry} />
        </div>
      ) : null}
      {!loading && price?.historyError ? (
        <>
          <ProblemDisplay error={price.historyError} heading="The price history is not available" />
          <RetryButton onRetry={retry} />
        </>
      ) : null}
    </section>
  );
}

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (isBehind(error)) {
    return (
      <div className="notice-box" role="status">
        <p>
          {isUpdating(error)
            ? "The price and the chart are still being updated. Your trade is made, and your balance and shares already include it."
            : "The price of this market is not here yet. It usually comes a moment after the opening."}
        </p>
        <RetryButton onRetry={onRetry} />
      </div>
    );
  }
  return (
    <>
      <ProblemDisplay error={error} heading="The price is not available" />
      <RetryButton onRetry={onRetry} />
    </>
  );
}

const RetryButton = ({ onRetry }: { onRetry: () => void }) => (
  <button type="button" className="button button-quiet" onClick={onRetry}>
    Read the price again
  </button>
);

function Figures({ market }: { market: PricedMarket }) {
  const yes = market.currentPriceYesMicro;
  // Only a market still open, or one resolved YES or NO (a share is worth a whole credit or nothing), has a price now.
  const last = market.status === "closed" || market.outcome === "INVALID" ? "Last " : "";
  return (
    <>
      {market.status === "open" ? <OddsBar yesMicro={yes} caption="Current price" /> : null}
      <dl className="stats">
        <Stat label={`${last}YES price`}>{formatPrice(yes)}</Stat>
        <Stat label={`${last}NO price`}>{formatPrice(noPriceFor(yes))}</Stat>
        <Stat label="Traded">
          {formatMicroCredits(market.volumeMicro)} in {market.tradeCount} {market.tradeCount === 1 ? "trade" : "trades"}
        </Stat>
        <Stat label="Last trade">{market.lastTradeAt ? <Time value={market.lastTradeAt} /> : "None yet"}</Stat>
      </dl>
    </>
  );
}
