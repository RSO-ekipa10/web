import type { History } from "../../api/market-data";
import { formatDateTime, formatMicro } from "../../lib/format";
import { formatPrice } from "../../lib/units";
import { priceLine } from "./price-line";
import type { PricePoint } from "./price-line";

const ONE_CREDIT = 1_000_000;
/** From the top down, as the labels stand beside the plot. */
const GRID = [1_000_000, 750_000, 500_000, 250_000, 0];
const TABLE_ROWS = 50;

const when = (time: number): string => formatDateTime(new Date(time).toISOString());

function describe({ buckets, previousCloseYesMicro }: History, first: PricePoint, last: PricePoint): string {
  const known = previousCloseYesMicro === null ? [] : [previousCloseYesMicro];
  const low = Math.min(...known, ...buckets.map((bucket) => bucket.lowYesMicro));
  const high = Math.max(...known, ...buckets.map((bucket) => bucket.highYesMicro));
  return `YES price over time: ${formatPrice(first.yesMicro)} on ${when(first.time)}, ${formatPrice(last.yesMicro)} on ${when(last.time)}, never below ${formatPrice(low)} or above ${formatPrice(high)}.`;
}

/**
 * The price history as a line from 0 to 1 credit. The plot stretches to the width there is, so its labels are text beside
 * it, not in it, and stay readable on a phone. Screen readers get the line in a sentence, and everybody the numbers.
 */
export function PriceChart({ history }: { history: History }) {
  const line = priceLine(history);
  const first = line[0];
  const last = line.at(-1);
  if (!first || !last) return <p>There is no price to draw yet.</p>;

  const span = Math.max(1, last.time - first.time);
  const x = (time: number) => ((time - first.time) / span) * 100;
  const y = (yesMicro: number) => 100 - (yesMicro / ONE_CREDIT) * 100;
  const place = ({ time, yesMicro }: PricePoint) => `${x(time).toFixed(2)} ${y(yesMicro).toFixed(2)}`;

  return (
    <figure className="price-chart">
      <div className="chart-prices" aria-hidden="true">
        {GRID.map((price) => (
          <span key={price}>{formatPrice(price)}</span>
        ))}
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={describe(history, first, last)}>
        {GRID.map((price) => (
          <line key={price} className="chart-grid" x1="0" x2="100" y1={y(price)} y2={y(price)} />
        ))}
        <path className="chart-line" d={`M${line.map(place).join(" L")}`} />
        {/* A line of no length with round ends: a circle would stretch with the plot. */}
        <path className="chart-end" d={`M${place(last)} h0`} />
      </svg>
      <div className="chart-times" aria-hidden="true">
        <span>{when(first.time)}</span>
        <span>{when(last.time)}</span>
      </div>
      <figcaption>
        <PriceTable history={history} />
      </figcaption>
    </figure>
  );
}

function PriceTable({ history }: { history: History }) {
  const newest = history.buckets.slice(-TABLE_ROWS).reverse();
  if (newest.length === 0) return null;
  return (
    <details>
      <summary>Show the numbers</summary>
      {newest.length < history.buckets.length ? <p className="hint">The newest {TABLE_ROWS} intervals with trades.</p> : null}
      <div className="table-wrap">
        <table>
          <caption className="sr-only">YES price per interval, the newest first</caption>
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">First</th>
              <th scope="col">Highest</th>
              <th scope="col">Lowest</th>
              <th scope="col">Last</th>
              <th scope="col">Credits traded</th>
              <th scope="col">Trades</th>
            </tr>
          </thead>
          <tbody>
            {newest.map((bucket) => (
              <tr key={bucket.start}>
                <th scope="row">{formatDateTime(bucket.start)}</th>
                <td data-label="First">{formatPrice(bucket.openYesMicro)}</td>
                <td data-label="Highest">{formatPrice(bucket.highYesMicro)}</td>
                <td data-label="Lowest">{formatPrice(bucket.lowYesMicro)}</td>
                <td data-label="Last">{formatPrice(bucket.closeYesMicro)}</td>
                <td data-label="Credits traded">{formatMicro(bucket.volumeMicro)}</td>
                <td data-label="Trades">{bucket.trades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
