import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { getMarket } from "../../api/markets";
import type { Market } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { useBalanceSignal } from "../../components/BalanceContext";
import { Icon } from "../../components/Icon";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { focusLost } from "../../lib/focus";
import { formatCredits, formatRelative } from "../../lib/format";
import { isUuid } from "../../lib/ids";
import { formatStartingPrice, noStartingPrice, startingPriceMicro } from "../../lib/units";
import { AdminActions } from "./AdminActions";
import { marketStatusClass, OddsBar } from "./MarketVisuals";
import { PricePanel } from "./PricePanel";
import { useHasOpenTrade } from "./sent-trades";
import { ShareMarket } from "./ShareMarket";
import { TradePanel } from "./TradePanel";
import { marketStatusText, openedTooLate, tradingEnded } from "./wording";

/**
 * While trading funds a market (202, "opening") the page reads it again this often for the first minute, then every
 * 15 seconds until the funding is decided: the page tells the admin that it checks by itself.
 */
export const OPENING_POLL_MS = 2000;
export const OPENING_FAST_READS = 30;
export const OPENING_SLOW_POLL_MS = 15_000;

/** Why a trader cannot trade any more; winnings go into the balance, which the portfolio shows. */
function traderNotice(market: Market, ended: boolean): ReactNode {
  if (ended) {
    return "Trading ended at the close time, so nothing more can be bought or sold. The market closes by itself and a tenant admin resolves it next; each winning share then pays one credit into your balance.";
  }
  if (market.status === "closed") {
    return (
      <>
        Trading has ended. Once the market is resolved, each winning share pays one credit into your balance; what you hold is in <Link to="/portfolio">your portfolio</Link>.
      </>
    );
  }
  if (market.status === "resolved" && market.outcome === "INVALID") {
    return (
      <>
        Trading has ended. The question could not be answered, so no side won, and what you paid for shares, less what you got for those you sold, comes back into your balance. If sales at a profit left the market with too little for that, every refund is cut by the same share. Your balance is in{" "}
        <Link to="/portfolio">your portfolio</Link>.
      </>
    );
  }
  if (market.status === "resolved") {
    return (
      <>
        Trading has ended. Each {market.outcome ?? "winning"} share pays one credit into your balance, shown in <Link to="/portfolio">your portfolio</Link>.
      </>
    );
  }
  return null;
}

interface Loaded {
  market: Market | null;
  error: unknown;
  loading: boolean;
  /** Trading did not take the funding after all: the market was opening and is a draft again. */
  unfunded: boolean;
}

/** What a read brings. One that started before an action can end after its answer and has the older state then. */
function afterRead(previous: Loaded, read: Market): Loaded {
  const known = previous.market?.id === read.id ? previous.market : null;
  const market = known !== null && known.version > read.version ? known : read;
  const unfunded = market.status === "draft" && (known?.status === "opening" || (known?.status === "draft" && previous.unfunded));
  return { market, error: null, loading: false, unfunded };
}

/** One market (GET /v1/markets/{id}): what it trades at, a trader's purchases and sales while it is open, a tenant admin's actions. */
export function MarketPage() {
  const { marketId = "" } = useParams();
  const api = useApi();
  const { user } = useAuth();
  const { refresh } = useBalanceSignal();
  const created = (useLocation().state as { created?: boolean } | null)?.created === true;
  const [loaded, setLoaded] = useState<Loaded>({ market: null, error: null, loading: true, unfunded: false });
  const [round, setRound] = useState(0);
  // With its market: a sequence counts within one market, and the page can move on to another.
  const [traded, setTraded] = useState<{ marketId: string; sequence: number } | null>(null);
  // The market in which an order or a sale has no answer yet: its forms outlive the trading, to send it again. The forms
  // say so once they are there; what an earlier visit left brings them up.
  const [unsettledIn, setUnsettledIn] = useState<string | null>(null);
  const openingReads = useRef(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reload = useCallback(() => {
    setLoaded((previous) => ({ ...previous, loading: true }));
    setRound((value) => value + 1);
  }, []);

  useEffect(() => {
    // A cut-off or mistyped link: markets would answer 400, and asking again never helps.
    if (!isUuid(marketId)) return;
    const controller = new AbortController();
    getMarket(api, marketId, controller.signal).then(
      (market) => {
        if (!controller.signal.aborted) setLoaded((previous) => afterRead(previous, market));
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

  // Keyed on the error as well: a failed read changes nothing else, and the next read must still come.
  useEffect(() => {
    if (status !== "opening") {
      openingReads.current = 0;
      return;
    }
    const pause = openingReads.current < OPENING_FAST_READS ? OPENING_POLL_MS : OPENING_SLOW_POLL_MS;
    const timer = setTimeout(() => {
      openingReads.current += 1;
      reload();
    }, pause);
    return () => clearTimeout(timer);
  }, [status, loaded.market, loaded.error, reload]);

  const { market, error, loading } = loaded;
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const isTrader = user?.roles.includes("trader") ?? false;
  // Trading refuses buys and sales from the close time on, even before an admin closes the market.
  const ended = market !== null && tradingEnded(market);
  const tooLate = market !== null && openedTooLate(market);
  const trading = market !== null && isTrader && market.status === "open" && !ended;

  const hasOpenTrade = useHasOpenTrade(market?.id ?? marketId);
  const panel = trading || (market !== null && isTrader && (unsettledIn === market.id || hasOpenTrade));

  // When trading reports the market closed, the trade forms go and their focus with them; the notice that replaces them takes
  // the focus, so a screen reader says why. So it is when the last open order is forgotten after that. Focus elsewhere on
  // the page stays where it is.
  const before = useRef({ trading, panel });
  useEffect(() => {
    const gone = (before.current.trading && !trading) || (before.current.panel && !panel);
    if (gone && document.activeElement === document.body) noticeRef.current?.focus();
    before.current = { trading, panel };
  }, [trading, panel]);

  // A resolution takes "Run the market" away, and a read after a lost answer the button that was pressed: the focus goes to
  // the market's name. Not while a market opens: that status moves by itself, and nothing was pressed.
  const statusBefore = useRef(status);
  useEffect(() => {
    const before = statusBefore.current;
    statusBefore.current = status;
    if ((before === "open" || before === "closed") && status !== before && focusLost()) headingRef.current?.focus();
  }, [status]);

  const malformed = !isUuid(marketId);
  if (!market || malformed) {
    if (loading && !malformed) return <StatusMessage>Loading the market...</StatusMessage>;
    if (malformed || (error instanceof ApiError && (error.status === 404 || (error.status === 400 && error.code === "validation_failed")))) {
      return (
        <section>
          <h1>Market not found</h1>
          <p>There is no such market in your organization, or it is not open yet.</p>
          <p>
            <Link className="back-link" to="/markets">
              <Icon name="back" />
              All markets
            </Link>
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

  const opened = market.status !== "draft" && market.status !== "opening";
  const notice = isTrader ? traderNotice(market, ended) : null;
  // The answer to an older trade can come last, or again; the chart already waits for the newer one.
  const onTraded = (sequence: number) =>
    setTraded((previous) => (previous?.marketId === market.id && previous.sequence > sequence ? previous : { marketId: market.id, sequence }));
  return (
    <section aria-busy={loading}>
      <Link className="back-link" to="/markets">
        <Icon name="back" />
        All markets
      </Link>
      <div className="market-header">
        <h1 ref={headingRef} tabIndex={-1}>
          {market.question}
        </h1>
        {market.description ? <p className="market-description">{market.description}</p> : null}
        {market.status === "open" || market.status === "draft" ? (
          <p className="market-meta">
            <Icon name="clock" />
            {ended ? "Trading ended" : tooLate ? "Was to close" : "Closes"} {formatRelative(market.closeTime)}
          </p>
        ) : null}
        {/* Once the market is open its price moves, and the price panel shows it. */}
        {opened ? null : <OddsBar yesMicro={startingPriceMicro(market.startingPrice)} caption="Starting price" />}
      </div>
      {created && market.status === "draft" && !tooLate ? (
        <p className="success" role="status">
          The market is a draft. Open it to fund it from your balance and let the members trade.
        </p>
      ) : null}
      {loaded.unfunded ? (
        <p className="notice-box" role="status">
          Trading did not take the funding, so the market is a draft again and nothing was taken from the balance.
          {tooLate ? null : <> Check that its creator has at least {formatCredits(market.fundingAmount)}, then open it again.</>}
        </p>
      ) : null}
      {error ? <ProblemDisplay error={error} heading="Could not read the market again" /> : null}
      <div key={market.id} className={panel ? "market-layout market-layout-trading" : "market-layout"}>
        <div className="market-main">
          {opened ? <PricePanel marketId={market.id} status={market.status} afterSequence={traded?.marketId === market.id ? traded.sequence : undefined} /> : null}
          <dl className="stats">
            <Stat label="Status" valueClassName={marketStatusClass(market)}>
              {marketStatusText(market)}
            </Stat>
            <Stat label="Trading closes">
              <Time value={market.closeTime} />
            </Stat>
            <Stat label="Starting price">
              YES {formatStartingPrice(market.startingPrice)}, NO {formatStartingPrice(noStartingPrice(market.startingPrice))}
            </Stat>
            <Stat label="Funding">{formatCredits(market.fundingAmount)}</Stat>
            {market.openedAt ? (
              <Stat label="Opened">
                <Time value={market.openedAt} />
              </Stat>
            ) : null}
            {market.closedAt ? (
              <Stat label="Closed">
                <Time value={market.closedAt} />
              </Stat>
            ) : null}
            {market.resolvedAt ? (
              <Stat label="Resolved">
                <Time value={market.resolvedAt} />
              </Stat>
            ) : null}
          </dl>
          {notice ? (
            <p className="notice-box" ref={noticeRef} tabIndex={-1}>
              {notice}
            </p>
          ) : null}
          {isAdmin && !isTrader && market.status === "open" && !ended ? (
            <p className="notice">Tenant admins run the organization's markets and do not trade in them.</p>
          ) : null}
          {isAdmin && user ? (
            <AdminActions market={market} userId={user.id} onChange={(next) => setLoaded({ market: next, error: null, loading: false, unfunded: false })} onStale={reload} />
          ) : null}
          {user ? <ShareMarket key={market.id} market={market} userId={user.id} isAdmin={isAdmin} /> : null}
        </div>
        {/* The forms read the open orders and sales once, and those belong to one user in one organization. */}
        {panel && user ? <TradePanel key={`${user.id}.${user.tenantId ?? ""}`} marketId={market.id} onMarketChanged={reload} onTraded={onTraded} open={trading} onUnsettled={setUnsettledIn} /> : null}
      </div>
    </section>
  );
}
