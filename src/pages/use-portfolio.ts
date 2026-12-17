import { useCallback, useEffect, useState } from "react";
import { useApi } from "../api/ApiContext";
import { getPortfolio } from "../api/trading";
import type { Portfolio } from "../api/trading";
import { useBalanceSignal } from "../components/BalanceContext";

export interface PortfolioState {
  portfolio: Portfolio | null;
  error: unknown;
  /** No answer yet to the latest read. */
  loading: boolean;
  reload: () => void;
}

interface Answer {
  portfolio: Portfolio | null;
  error: unknown;
  /** The read it answers; another read is still on its way while this differs from the current one. */
  read: string | null;
}

export interface PortfolioReadOptions {
  /** Read again whenever it changes: the header passes the path, so the balance follows the user around. */
  refreshKey?: string;
  /** Passed on to the service; the header shows no lists and asks for 1. */
  limit?: number;
}

/**
 * GET /v1/trading/portfolio, read again on reload(), on a change of `refreshKey` and whenever a page signals that
 * credits moved (BalanceContext). The last answer stays while the next one loads.
 */
export function usePortfolio({ refreshKey = "", limit }: PortfolioReadOptions = {}): PortfolioState {
  const api = useApi();
  const { version, seen } = useBalanceSignal();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<Answer>({ portfolio: null, error: null, read: null });
  const read = `${refreshKey}#${version}#${round}`;

  useEffect(() => {
    const controller = new AbortController();
    getPortfolio(api, { limit, signal: controller.signal }).then(
      (portfolio) => {
        if (controller.signal.aborted) return;
        setAnswer({ portfolio, error: null, read });
        seen(portfolio.balanceMicro);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setAnswer((previous) => ({ ...previous, error, read }));
      },
    );
    return () => controller.abort();
  }, [api, read, limit, seen]);

  const reload = useCallback(() => setRound((value) => value + 1), []);
  return { portfolio: answer.portfolio, error: answer.error, loading: answer.read !== read, reload };
}
