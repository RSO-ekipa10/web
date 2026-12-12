import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { getMarket } from "../../api/markets";
import type { Market } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatCredits } from "../../lib/format";
import { formatStartingPrice, noStartingPrice } from "../../lib/units";
import { AdminActions } from "./AdminActions";
import { BuyForm } from "./BuyForm";
import { marketStatusText } from "./wording";

/** While trading funds a market (202, "opening") the page reads it again this often, at most this many times (a minute). */
export const OPENING_POLL_MS = 2000;
export const OPENING_POLL_MAX = 30;

interface Loaded {
  market: Market | null;
  error: unknown;
  loading: boolean;
}

/** One market (GET /v1/markets/{id}): a trader buys shares while it is open, a tenant admin runs it. */
export function MarketPage() {
  const { marketId = "" } = useParams();
  const api = useApi();
  const { user } = useAuth();
  const { refresh } = useBalanceSignal();
  const created = (useLocation().state as { created?: boolean } | null)?.created === true;
  const [loaded, setLoaded] = useState<Loaded>({ market: null, error: null, loading: true });
  const [round, setRound] = useState(0);
  const openingReads = useRef(0);
  const reload = useCallback(() => {
    setLoaded((previous) => ({ ...previous, loading: true }));
    setRound((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getMarket(api, marketId, controller.signal).then(
      (market) => {
        if (!controller.signal.aborted) setLoaded({ market, error: null, loading: false });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoaded((previous) => ({ ...previous, error, loading: false }));
      },
    );
    return () => controller.abort();
  }, [api, marketId, round]);

  const status = loaded.market?.status;
  // A funding that went through while the page waited has moved the header's balance.
  const lastStatus = useRef(status);
  useEffect(() => {
    if (lastStatus.current === "opening" && status === "open") refresh();
    lastStatus.current = status;
  }, [status, refresh]);

  useEffect(() => {
    if (status !== "opening") {
      openingReads.current = 0;
      return;
    }
    if (openingReads.current >= OPENING_POLL_MAX) return;
    const timer = setTimeout(() => {
      openingReads.current += 1;
      reload();
    }, OPENING_POLL_MS);
    return () => clearTimeout(timer);
  }, [status, loaded.market, reload]);

  const { market, error, loading } = loaded;
  if (!market) {
    if (loading) return <StatusMessage>Loading the market...</StatusMessage>;
    if (error instanceof ApiError && error.status === 404) {
      return (
        <section>
          <h1>Market not found</h1>
          <p>There is no such market in your organization, or it is not open yet.</p>
          <p>
            <Link to="/markets">All markets</Link>
          </p>
        </section>
      );
    }
    return (
      <section>
        <h1>Market</h1>
        <ProblemDisplay error={error} heading="Could not load the market" />
        <button type="button" className="button button-quiet" onClick={reload}>
          Try again
        </button>
      </section>
    );
  }

  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const isTrader = user?.roles.includes("trader") ?? false;
  return (
    <section aria-busy={loading}>
      <p>
        <Link to="/markets">All markets</Link>
      </p>
      <h1>{market.question}</h1>
      {created && market.status === "draft" ? (
        <p className="success" role="status">
          The market is a draft. Open it to fund it from your balance and let the members trade.
        </p>
      ) : null}
      {market.description ? <p className="market-description">{market.description}</p> : null}
      <dl className="details">
        <dt>Status</dt>
        <dd>{marketStatusText(market)}</dd>
        <dt>Trading closes</dt>
        <dd>
          <Time value={market.closeTime} />
        </dd>
        <dt>Starting price</dt>
        <dd>
          YES {formatStartingPrice(market.startingPrice)}, NO {formatStartingPrice(noStartingPrice(market.startingPrice))}
        </dd>
        <dt>Funding</dt>
        <dd>{formatCredits(market.fundingAmount)}</dd>
        {market.openedAt ? (
          <>
            <dt>Opened</dt>
            <dd>
              <Time value={market.openedAt} />
            </dd>
          </>
        ) : null}
        {market.closedAt ? (
          <>
            <dt>Closed</dt>
            <dd>
              <Time value={market.closedAt} />
            </dd>
          </>
        ) : null}
        {market.resolvedAt ? (
          <>
            <dt>Resolved</dt>
            <dd>
              <Time value={market.resolvedAt} />
            </dd>
          </>
        ) : null}
      </dl>
      {error ? <ProblemDisplay error={error} heading="Could not read the market again" /> : null}
      {isTrader && market.status === "open" ? <BuyForm marketId={market.id} onMarketChanged={reload} /> : null}
      {isTrader && (market.status === "closed" || market.status === "resolved") ? (
        <p>
          Trading has ended. What you hold and what it paid out are in <Link to="/portfolio">your portfolio</Link>.
        </p>
      ) : null}
      {isAdmin && user ? (
        <AdminActions market={market} userId={user.id} onChange={(next) => setLoaded({ market: next, error: null, loading: false })} onStale={reload} />
      ) : null}
    </section>
  );
}
