import type { Market, Outcome } from "./markets";
import type { ApiClient, Page } from "./types";

// What the web app asks market-data, which builds its answers from the events of markets and trading and so trails them
// by a moment. contracts/market-data.openapi.yaml is the truth. A price is in microcredits per share: 550,000 is 0.55.

/** It learns of a market when it opens: drafts and markets being opened are only in the markets service. */
export type PricedStatus = Extract<Market["status"], "open" | "closed" | "resolved">;

export interface PricedMarket {
  marketId: string;
  question: string;
  status: PricedStatus;
  closeTime: string;
  openedAt: string;
  closedAt: string | null;
  resolvedAt: string | null;
  outcome: Outcome | null;
  startingPriceYesMicro: number;
  /** Null before the first trade. */
  lastPriceYesMicro: number | null;
  /** The one to show: 1,000,000 or 0 once resolved YES or NO, else the last trade's, else the starting price. */
  currentPriceYesMicro: number;
  /** Microcredits traded. */
  volumeMicro: number;
  tradeCount: number;
  /** The sequence of the newest trade included, 0 without one. */
  lastTradeSequence: number;
  lastTradeAt: string | null;
  version: number;
}

export interface PricedMarketsQuery {
  status?: PricedStatus | undefined;
  cursor?: string | null;
}

/** The list of the markets service stands in for a slow answer, so nobody waits the usual limit for the prices. */
export const PRICES_LIMIT_MS = 5000;

/** Newest first; traders and tenant admins read the same list. */
export async function listPricedMarkets(api: ApiClient, { status, cursor }: PricedMarketsQuery = {}, signal?: AbortSignal): Promise<Page<PricedMarket>> {
  const query = { status, limit: 20, cursor };
  return (await api.request<Page<PricedMarket>>("/v1/market-data/markets", { query, limitMs: PRICES_LIMIT_MS, ...(signal ? { signal } : {}) })).data;
}

/** The service takes no more ids in one request. */
export const NAMED_MARKETS_MAX = 100;

/** The named markets in one request; one that market-data does not know is left out of the answer. */
export async function getPricedMarkets(api: ApiClient, marketIds: readonly string[], signal?: AbortSignal): Promise<PricedMarket[]> {
  const query = { ids: marketIds.join(",") };
  return (await api.request<Page<PricedMarket>>("/v1/market-data/markets", { query, limitMs: PRICES_LIMIT_MS, ...(signal ? { signal } : {}) })).data.items;
}

export const HISTORY_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type HistoryInterval = (typeof HISTORY_INTERVALS)[number];

/** The trades of one interval; one without a trade is left out. */
export interface Bucket {
  start: string;
  openYesMicro: number;
  highYesMicro: number;
  lowYesMicro: number;
  closeYesMicro: number;
  volumeMicro: number;
  trades: number;
}

export interface History {
  marketId: string;
  interval: HistoryInterval;
  /** The range is [from, to). */
  from: string;
  to: string;
  /** The last price before the first bucket; null when there is none. */
  previousCloseYesMicro: number | null;
  /** Oldest first. */
  buckets: Bucket[];
  nextCursor: string | null;
}

const pathOf = (marketId: string): string => `/v1/market-data/markets/${encodeURIComponent(marketId)}`;

/**
 * 404 until the event of the market's opening has arrived. With `afterSequence`, the `tradeSequence` of a trade just
 * made, `409 updating` until that trade is included; the same holds for the history.
 */
export const getPricedMarket = (api: ApiClient, marketId: string, afterSequence?: number, signal?: AbortSignal): Promise<PricedMarket> =>
  api.get<PricedMarket>(pathOf(marketId), { afterSequence }, signal);

/** The newest part of the price history that the service gives without a range (1,000 intervals), all its pages in one. */
export async function getHistory(
  api: ApiClient,
  marketId: string,
  interval: HistoryInterval,
  afterSequence?: number,
  signal?: AbortSignal,
): Promise<History> {
  const read = (cursor: string | null) => api.get<History>(`${pathOf(marketId)}/history`, { interval, limit: 500, cursor, afterSequence }, signal);
  const history = await read(null);
  const buckets = [...history.buckets];
  let cursor = history.nextCursor;
  while (cursor !== null) {
    const page = await read(cursor);
    buckets.push(...page.buckets);
    cursor = page.nextCursor;
  }
  return { ...history, buckets, nextCursor: null };
}
