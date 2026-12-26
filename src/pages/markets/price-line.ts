import type { History, HistoryInterval } from "../../api/market-data";

const MINUTE = 60_000;
const LENGTH_MS: Readonly<Record<HistoryInterval, number>> = { "1m": MINUTE, "5m": 5 * MINUTE, "15m": 15 * MINUTE, "1h": 60 * MINUTE, "4h": 240 * MINUTE, "1d": 1440 * MINUTE };

export interface PricePoint {
  /** Milliseconds since 1970. */
  time: number;
  yesMicro: number;
}

/**
 * The YES price as the corners of a line. Within an interval with trades it moves from the price before to the
 * interval's last one; without a trade it stays, up to the end of the range. Empty when no price is known.
 */
export function priceLine({ interval, from, to, previousCloseYesMicro, buckets }: History): PricePoint[] {
  const first = buckets[0];
  let price = previousCloseYesMicro ?? first?.openYesMicro;
  if (price === undefined) return [];
  const end = Date.parse(to);
  const points: PricePoint[] = [];
  const add = (time: number, yesMicro: number) => {
    const last = points.at(-1);
    if (last?.time !== time || last.yesMicro !== yesMicro) points.push({ time, yesMicro });
  };
  add(Date.parse(previousCloseYesMicro === null && first ? first.start : from), price);
  for (const bucket of buckets) {
    const start = Date.parse(bucket.start);
    add(start, price);
    price = bucket.closeYesMicro;
    add(Math.min(start + LENGTH_MS[interval], end), price);
  }
  add(end, price);
  return points;
}
