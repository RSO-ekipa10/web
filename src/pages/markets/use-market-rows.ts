import { useCallback } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { listPricedMarkets } from "../../api/market-data";
import type { PricedMarket, PricedStatus } from "../../api/market-data";
import { listMarkets } from "../../api/markets";
import type { Market } from "../../api/markets";
import type { ApiClient, Page } from "../../api/types";
import { usePagedList } from "../../lib/use-paged-list";
import type { PagedList } from "../../lib/use-paged-list";

/** A line of the market list. */
export interface MarketRow extends Pick<Market, "id" | "question" | "status" | "closeTime" | "outcome"> {
  /** What market-data knows; null in a row from the markets service. */
  trading: { priceYesMicro: number; volumeMicro: number } | null;
}

const pricedRow = ({ marketId, question, status, closeTime, outcome, currentPriceYesMicro, volumeMicro }: PricedMarket): MarketRow => ({
  id: marketId,
  question,
  status,
  closeTime,
  outcome,
  trading: { priceYesMicro: currentPriceYesMicro, volumeMicro },
});

const plainRow = ({ id, question, status, closeTime, outcome }: Market): MarketRow => ({ id, question, status, closeTime, outcome, trading: null });

/** Without a status a tenant admin gets the drafts and the markets being opened as well; they have lists of their own. */
const wasOpened = ({ status }: Market): boolean => status !== "draft" && status !== "opening";

/** market-data gave no answer, or a broken one. A 4xx is about the request, and markets would answer no better. */
const isAway = (error: unknown): boolean => error instanceof ApiError && (error.status < 400 || error.status >= 500);

// The cursor of a page without prices, told apart from market-data's: each service reads only its own.
const WITHOUT_PRICES = "markets:";

async function pageWithoutPrices(api: ApiClient, status: PricedStatus | undefined, cursor: string | null, signal: AbortSignal): Promise<Page<MarketRow>> {
  const { items, nextCursor } = await listMarkets(api, { status, cursor }, signal);
  return { items: items.filter(wasOpened).map(plainRow), nextCursor: nextCursor === null ? null : `${WITHOUT_PRICES}${nextCursor}` };
}

/**
 * The open, closed and resolved markets with their prices, from market-data. When it cannot answer the first page, the
 * whole list comes from the markets service instead, without prices: trading does not need market-data, so its failure
 * must not hide the markets.
 */
export function usePricedRows(status: PricedStatus | undefined): PagedList<MarketRow> {
  const api = useApi();
  const fetchPage = useCallback(
    async (cursor: string | null, signal: AbortSignal): Promise<Page<MarketRow>> => {
      if (cursor?.startsWith(WITHOUT_PRICES)) return pageWithoutPrices(api, status, cursor.slice(WITHOUT_PRICES.length), signal);
      try {
        const { items, nextCursor } = await listPricedMarkets(api, { status, cursor }, signal);
        return { items: items.map(pricedRow), nextCursor };
      } catch (error) {
        if (cursor !== null || !isAway(error)) throw error;
        return pageWithoutPrices(api, status, null, signal);
      }
    },
    [api, status],
  );
  return usePagedList(fetchPage);
}

/** A tenant admin's drafts, or the markets being opened. */
export function useUnopenedMarkets(status: "draft" | "opening"): PagedList<Market> {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listMarkets(api, { status, cursor }, signal), [api, status]);
  return usePagedList(fetchPage);
}
