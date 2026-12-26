import { useRef, useState } from "react";
import type { Period } from "../../api/market-data-graphql";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { formatPrice, formatPriceChange } from "../../lib/units";
import { MarketList, MarketTable } from "./MarketTable";
import type { Column } from "./MarketTable";
import { linePath } from "./price-line";
import type { PricePoint } from "./price-line";
import { useMarketOverview } from "./use-market-overview";
import type { OverviewRow } from "./use-market-overview";

const PERIOD_LABELS: Readonly<Record<Period, string>> = { "24h": "24 hours", "7d": "7 days" };

/** What the markets of the organization trade at and how their prices moved, from market-data alone. */
export function MarketDataPage() {
  const [period, setPeriod] = useState<Period>("24h");
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section>
      <h1 ref={heading} tabIndex={-1}>
        Market data
      </h1>
      <div className="field market-filter">
        <label htmlFor="overview-period">Period</label>
        <select id="overview-period" value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
          {(Object.keys(PERIOD_LABELS) as Period[]).map((value) => (
            <option key={value} value={value}>
              {PERIOD_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <p className="hint">
        The change is that of the YES price over the period, or since the opening when the market opened later. The line runs from 0 to 1 credit. A resolved market has no change: its price
        is what a YES share paid, and one resolved as invalid has none.
      </p>
      <Overview key={period} period={period} onRetry={() => heading.current?.focus()} />
    </section>
  );
}

/** An invalid market gives back what was paid. The price market-data has for it is its last trade's, not what a share paid. */
const priceOf = ({ outcome, currentPriceYesMicro }: OverviewRow): string => (outcome === "INVALID" ? "-" : formatPrice(currentPriceYesMicro));

/** A resolved market's price is what its shares paid, if anything, so it is not set against the prices before. */
function changeOf({ status, currentPriceYesMicro, line }: OverviewRow): string {
  const first = line[0];
  return status === "resolved" || !first ? "-" : formatPriceChange(first.yesMicro, currentPriceYesMicro);
}

function Overview({ period, onRetry }: { period: Period; onRetry: () => void }) {
  const list = useMarketOverview(period);
  const withoutLine = list.items.find(({ historyError }) => historyError !== null);
  // The button goes while the prices are read, so the keyboard goes on from the page's heading.
  const retry = () => {
    list.retryHistories();
    onRetry();
  };
  const columns: readonly Column<OverviewRow>[] = [
    { label: "YES price", value: priceOf },
    { label: `Change in ${PERIOD_LABELS[period]}`, value: changeOf },
    { label: "Price over time", value: (row) => <Sparkline line={row.line} /> },
  ];
  return (
    <MarketList list={list} what="markets">
      {list.retrying ? (
        <StatusMessage>Reading the prices over time...</StatusMessage>
      ) : withoutLine ? (
        <>
          <ProblemDisplay error={withoutLine.historyError} heading="Some prices over time are not available" />
          <button type="button" className="button button-quiet" onClick={retry}>
            Read them again
          </button>
        </>
      ) : null}
      {list.items.length > 0 ? (
        <MarketTable caption={`Prices of the last ${PERIOD_LABELS[period]}`} rows={list.items} columns={columns} />
      ) : (
        <div className="empty">
          <p>No market has been opened in your organization yet.</p>
        </div>
      )}
    </MarketList>
  );
}

/** The line in small, with its two ends in words for a screen reader. */
function Sparkline({ line }: { line: PricePoint[] }) {
  const first = line[0];
  const last = line.at(-1);
  if (!first || !last) return "-";
  return (
    <svg className="sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`YES price from ${formatPrice(first.yesMicro)} to ${formatPrice(last.yesMicro)}`}>
      <path d={linePath(line)} />
    </svg>
  );
}
