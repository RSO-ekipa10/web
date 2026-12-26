import { useCallback, useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { getPricedMarkets, NAMED_MARKETS_MAX } from "../../api/market-data";
import type { PricedMarket } from "../../api/market-data";
import type { Portfolio } from "../../api/trading";

const NONE: ReadonlyMap<string, PricedMarket> = new Map();

export interface PortfolioMarkets {
  /** By id. Empty until market-data has answered, and when it did not. */
  markets: ReadonlyMap<string, PricedMarket>;
  failed: boolean;
  reload: () => void;
}

/** Each market the portfolio names, once; those with shares first, since only they need a price. */
function marketIdsOf({ positions, recentTrades, payouts }: Portfolio): string[] {
  const ids = new Set([...positions, ...recentTrades, ...payouts].map(({ marketId }) => marketId));
  return [...ids].slice(0, NAMED_MARKETS_MAX);
}

/**
 * What market-data knows of the portfolio's markets, in one request for each portfolio read: the prices, and the
 * questions of the trades and payouts, which trading sends without them.
 */
export function usePortfolioMarkets(portfolio: Portfolio | null): PortfolioMarkets {
  const api = useApi();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ markets: ReadonlyMap<string, PricedMarket>; failedRound: number | null }>({ markets: NONE, failedRound: null });

  useEffect(() => {
    const ids = portfolio ? marketIdsOf(portfolio) : [];
    if (ids.length === 0) return;
    const controller = new AbortController();
    getPricedMarkets(api, ids, controller.signal).then(
      (found) => {
        if (!controller.signal.aborted) setAnswer({ markets: new Map(found.map((market) => [market.marketId, market])), failedRound: null });
      },
      () => {
        if (!controller.signal.aborted) setAnswer({ markets: NONE, failedRound: round });
      },
    );
    return () => controller.abort();
  }, [api, portfolio, round]);

  const reload = useCallback(() => setRound((value) => value + 1), []);
  return { markets: answer.markets, failed: answer.failedRound === round, reload };
}
