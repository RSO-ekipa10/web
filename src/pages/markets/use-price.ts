import { useCallback, useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { getHistory, getPricedMarket } from "../../api/market-data";
import type { History, HistoryInterval, PricedMarket } from "../../api/market-data";
import { MARKET_STATUSES } from "../../api/markets";
import type { MarketStatus } from "../../api/markets";
import type { ApiClient } from "../../api/types";

/** market-data trails the other services by a moment: a read that comes too early is repeated for about 2 seconds. */
export const CATCH_UP_PAUSE_MS = 500;
export const CATCH_UP_READS = 5;

/** market-data has not heard of the trader's own trade yet. */
export const isUpdating = (error: unknown): boolean => error instanceof ApiError && error.code === "updating";

/** The same, or it has not heard of the market's opening; the page knows from the markets service that it opened. */
export const isBehind = (error: unknown): boolean => isUpdating(error) || (error instanceof ApiError && error.code === "not_found");

/** The answer is from before the market was closed or resolved: it still has an earlier status than the page. */
const isOutdated = (market: PricedMarket, status: MarketStatus): boolean => MARKET_STATUSES.indexOf(market.status) < MARKET_STATUSES.indexOf(status);

export interface Price {
  market: PricedMarket;
  /** Null when only the history failed, for the reason in historyError: an operator can pause it alone. */
  history: History | null;
  historyError: unknown;
}

async function readPrice(api: ApiClient, marketId: string, interval: HistoryInterval, afterSequence: number | undefined, signal: AbortSignal): Promise<Price> {
  const [market, history] = await Promise.all([
    getPricedMarket(api, marketId, afterSequence, signal),
    getHistory(api, marketId, interval, afterSequence, signal).then(
      (found) => ({ history: found, historyError: null }),
      (error: unknown) => {
        if (isBehind(error)) throw error;
        return { history: null, historyError: error };
      },
    ),
  ]);
  return { market, ...history };
}

interface Answer {
  /** The last one that came; it stays while the next is read. */
  price: Price | null;
  error: unknown;
  /** The read it answers. */
  read: string | null;
}

export interface PriceState extends Omit<Answer, "read"> {
  loading: boolean;
  /** Still loading, because market-data has to catch up first. */
  catchingUp: boolean;
  /** The price is from before the market was closed or resolved, and stayed so for all the reads. */
  outdated: boolean;
  reload: () => void;
}

/**
 * A market's price and history, read again when the interval or the market's status changes, after a trade (its
 * `afterSequence`, which both must include), and on reload(). When the trade does not come in time, the price is the one
 * without it and `error` is the last `updating`.
 */
export function usePrice(marketId: string, interval: HistoryInterval, status: MarketStatus, afterSequence?: number): PriceState {
  const api = useApi();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<Answer>({ price: null, error: null, read: null });
  const [early, setEarly] = useState<string | null>(null);
  const read = `${interval}#${status}#${afterSequence}#${round}`;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    function again(count: number) {
      setEarly(read);
      timer = setTimeout(() => void attempt(count + 1), CATCH_UP_PAUSE_MS);
    }

    async function attempt(count: number): Promise<void> {
      try {
        const price = await readPrice(api, marketId, interval, afterSequence, controller.signal);
        if (controller.signal.aborted) return;
        if (isOutdated(price.market, status) && count < CATCH_UP_READS) again(count);
        else setAnswer({ price, error: null, read });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isBehind(error) && count < CATCH_UP_READS) return again(count);
        // The trade may never arrive there, so the newest price without it is shown, beside the reason.
        const without = isUpdating(error) ? await readPrice(api, marketId, interval, undefined, controller.signal).catch(() => null) : null;
        if (controller.signal.aborted) return;
        setAnswer((previous) => ({ price: without ?? previous.price, error, read }));
      }
    }

    void attempt(1);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, marketId, interval, status, afterSequence, read]);

  const reload = useCallback(() => setRound((value) => value + 1), []);
  const loading = answer.read !== read;
  return {
    price: answer.price,
    error: loading ? null : answer.error,
    loading,
    catchingUp: loading && early === read,
    outdated: !loading && !answer.error && answer.price !== null && isOutdated(answer.price.market, status),
    reload,
  };
}
