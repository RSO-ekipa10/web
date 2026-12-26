import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { listOverviewMarkets, OVERVIEW_PAGE, readPriceSteps } from "../../api/market-data-graphql";
import type { OverviewMarket, Period, PriceSteps } from "../../api/market-data-graphql";
import { usePagedList } from "../../lib/use-paged-list";
import type { PagedList } from "../../lib/use-paged-list";
import { priceLine } from "./price-line";
import type { PricePoint } from "./price-line";

export interface OverviewRow extends Omit<OverviewMarket, "marketId"> {
  id: string;
  /** The YES price over the period; empty when no price is known or the history failed. */
  line: PricePoint[];
  /** Why there is no line, or null. */
  historyError: unknown;
}

export interface MarketOverview extends PagedList<OverviewRow> {
  /** Reads the histories that failed again; the rows stay. */
  retryHistories: () => void;
  retrying: boolean;
}

function lineOf(steps: PriceSteps | Error | undefined): Pick<OverviewRow, "line" | "historyError"> {
  const known = steps !== undefined && !(steps instanceof Error);
  return { line: known ? priceLine(steps) : [], historyError: known ? null : steps };
}

/** The markets that have opened with their price over the period; a page is two requests, whatever the number of markets. */
export function useMarketOverview(period: Period): MarketOverview {
  const api = useApi();
  const [retrying, setRetrying] = useState(false);
  const retry = useRef<AbortController | null>(null);
  useEffect(() => () => retry.current?.abort(), []);

  // An operator can pause the history alone, so the prices show without it.
  const stepsOf = useCallback(
    (ids: string[], signal: AbortSignal) => readPriceSteps(api, ids, period, signal).catch((error: Error) => ids.map(() => error)),
    [api, period],
  );
  const fetchPage = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      const { items, nextCursor } = await listOverviewMarkets(api, cursor, signal);
      const steps = await stepsOf(items.map(({ marketId }) => marketId), signal);
      return { items: items.map(({ marketId, ...market }, index) => ({ id: marketId, ...market, ...lineOf(steps[index]) })), nextCursor };
    },
    [api, stepsOf],
  );
  const list = usePagedList(fetchPage);

  const retryHistories = async () => {
    const { signal } = (retry.current = new AbortController());
    const failed = list.items.filter(({ historyError }) => historyError !== null);
    // One query takes the histories of a page, no more.
    const batches = Array.from({ length: Math.ceil(failed.length / OVERVIEW_PAGE) }, (_, index) => failed.slice(index * OVERVIEW_PAGE, (index + 1) * OVERVIEW_PAGE));
    setRetrying(true);
    const steps = (await Promise.all(batches.map((batch) => stepsOf(batch.map(({ id }) => id), signal)))).flat();
    if (signal.aborted) return;
    failed.forEach((row, index) => list.replaceItem(({ id }) => id === row.id, { ...row, ...lineOf(steps[index]) }));
    setRetrying(false);
  };
  return { ...list, retryHistories: () => void retryHistories(), retrying };
}
