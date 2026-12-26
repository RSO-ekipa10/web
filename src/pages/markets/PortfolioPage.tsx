import { useRef } from "react";
import { Link } from "react-router";
import type { PricedMarket } from "../../api/market-data";
import type { FundedMarket, MarketStatus, PortfolioPosition } from "../../api/trading";
import { useAuth } from "../../auth/AuthContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatCreditsLikeBalance, formatMicro, formatMicroCredits } from "../../lib/format";
import { formatPrice, formatShares, noPriceFor, valueAtPrice } from "../../lib/units";
import { usePortfolio } from "../use-portfolio";
import { MarketLink } from "./MarketVisuals";
import { Payouts, Trades } from "./PortfolioHistory";
import { usePortfolioMarkets } from "./use-portfolio-markets";
import { TRADING_ENDED_LABEL, tradingEnded } from "./wording";

const STATUS_LABELS: Record<MarketStatus, string> = { funded: "Opening", open: "Open", closed: "Closed", resolved: "Resolved" };

/** Trading's status of a market, or "Trading ended" past its close time; the funded markets come without one. */
function statusPill({ status, closeTime = null }: { status: MarketStatus | null; closeTime?: string | null }) {
  if (tradingEnded({ status, closeTime })) return <span className="pill pill-ended">{TRADING_ENDED_LABEL}</span>;
  return <span className={`pill pill-${status === "funded" ? "opening" : (status ?? "unknown")}`}>{status === null ? "Unknown yet" : STATUS_LABELS[status]}</span>;
}

interface Valued {
  /** The YES price; null when market-data gave none. */
  yesMicro: number | null;
  /** The shares at that price: an estimate, since a sale takes the offers there are. */
  valueMicro: number | null;
}

/** A market resolved INVALID has no value at its last price: it pays back what was paid. */
function valueOf({ yesMicro, noMicro }: PortfolioPosition, market: PricedMarket | undefined): Valued {
  if (!market || market.outcome === "INVALID") return { yesMicro: null, valueMicro: null };
  const price = market.currentPriceYesMicro;
  return { yesMicro: price, valueMicro: valueAtPrice(yesMicro, price) + valueAtPrice(noMicro, 1_000_000 - price) };
}

/** The value of everything held, or null while one market has none: a part of it would read as the whole. */
function totalValue(positions: readonly PortfolioPosition[], markets: ReadonlyMap<string, PricedMarket>): number | null {
  let total = 0;
  for (const position of positions) {
    const { valueMicro } = valueOf(position, markets.get(position.marketId));
    if (valueMicro === null) return null;
    total += valueMicro;
  }
  return total;
}

/**
 * What the user holds in the organization of the session (GET /v1/trading/portfolio): the balance, what may be
 * withdrawn, the markets with shares, the recent trades and payouts and, for a tenant admin, the markets funded. The
 * prices are market-data's; without them the rest still shows.
 */
export function PortfolioPage() {
  const { user } = useAuth();
  const { portfolio, error, loading, reload } = usePortfolio();
  const prices = usePortfolioMarkets(portfolio);
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const marketsHeading = useRef<HTMLHeadingElement>(null);
  // The button goes while the prices are read, so the keyboard goes on from the heading.
  const readPricesAgain = () => {
    prices.reload();
    marketsHeading.current?.focus();
  };

  const questions = new Map<string, string>();
  for (const { marketId, question } of [...prices.markets.values(), ...(portfolio?.positions ?? []), ...(portfolio?.fundedMarkets ?? [])]) {
    if (question !== null) questions.set(marketId, question);
  }
  const total = portfolio && portfolio.positions.length > 0 ? totalValue(portfolio.positions, prices.markets) : null;

  return (
    <section aria-busy={loading}>
      <h1>Portfolio</h1>
      {loading && !portfolio ? <StatusMessage>Loading your portfolio...</StatusMessage> : null}
      {error && !portfolio ? (
        <>
          <ProblemDisplay error={error} heading="Your portfolio could not be loaded" />
          <button type="button" className="button button-quiet" onClick={reload}>
            Try again
          </button>
        </>
      ) : null}
      {portfolio ? (
        <>
          <dl className="stats">
            <Stat label="Balance" className="stat-feature">
              {formatMicroCredits(portfolio.balanceMicro)}
            </Stat>
            <Stat label="You can withdraw">{formatCreditsLikeBalance(portfolio.withdrawableCredits)}</Stat>
            {total === null ? null : <Stat label="Your shares at current prices">{formatMicroCredits(total)}</Stat>}
          </dl>
          <h2 ref={marketsHeading} tabIndex={-1}>
            Your markets
          </h2>
          {prices.failed ? (
            <div className="notice-box" role="status">
              <p>The current prices, and the questions of some markets, are not available right now.</p>
              <button type="button" className="button button-quiet" onClick={readPricesAgain}>
                Read the prices again
              </button>
            </div>
          ) : null}
          <Positions positions={portfolio.positions} markets={prices.markets} />
          {isAdmin && portfolio.recentTrades.length === 0 ? null : (
            <>
              <h2>Recent trades</h2>
              <Trades trades={portfolio.recentTrades} questions={questions} />
            </>
          )}
          <h2>Paid out to you</h2>
          <Payouts payouts={portfolio.payouts} questions={questions} />
          {isAdmin && portfolio.fundedMarkets ? (
            <>
              <h2>Markets you funded</h2>
              <Funded markets={portfolio.fundedMarkets} />
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function Positions({ positions, markets }: { positions: PortfolioPosition[]; markets: ReadonlyMap<string, PricedMarket> }) {
  if (positions.length === 0) {
    return (
      <div className="empty">
        <p>
          You hold no shares yet. <Link to="/wallet">Deposit credits</Link> and buy YES or NO in one of <Link to="/markets">your organization's markets</Link>.
        </p>
      </div>
    );
  }
  return (
    <>
      <p className="hint">
        The price is the one of the last trade, or the starting price before the first. The value is an estimate, your shares at that price: a sale can pay less, because it depends on the
        offers in the market.
      </p>
      <PositionsTable positions={positions} markets={markets} />
    </>
  );
}

/** The current price of each side held: "YES 0.62". */
function pricesHeld({ yesMicro, noMicro }: PortfolioPosition, priceYesMicro: number | null): string {
  if (priceYesMicro === null) return "-";
  const sides = [...(yesMicro > 0 ? [`YES ${formatPrice(priceYesMicro)}`] : []), ...(noMicro > 0 ? [`NO ${formatPrice(noPriceFor(priceYesMicro))}`] : [])];
  return sides.join(", ");
}

function PositionsTable({ positions, markets }: { positions: PortfolioPosition[]; markets: ReadonlyMap<string, PricedMarket> }) {
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">The markets you hold shares in</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">YES shares</th>
            <th scope="col">NO shares</th>
            <th scope="col">Current price</th>
            <th scope="col">Estimated value</th>
            <th scope="col">Status</th>
            <th scope="col">Closes</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((position) => {
            const market = markets.get(position.marketId);
            const { yesMicro, valueMicro } = valueOf(position, market);
            return (
              <tr key={position.marketId}>
                <th scope="row">
                  <MarketLink marketId={position.marketId} question={position.question ?? market?.question ?? null} />
                </th>
                <td data-label="YES shares" className={position.yesMicro > 0 ? "shares-yes" : "shares-none"}>
                  {formatShares(position.yesMicro)}
                </td>
                <td data-label="NO shares" className={position.noMicro > 0 ? "shares-no" : "shares-none"}>
                  {formatShares(position.noMicro)}
                </td>
                <td data-label="Current price">{pricesHeld(position, yesMicro)}</td>
                <td data-label="Estimated value">{valueMicro === null ? "-" : `${formatMicro(valueMicro)} credits`}</td>
                <td data-label="Status">{statusPill(position)}</td>
                <td data-label="Closes">{position.closeTime ? <Time value={position.closeTime} /> : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Funded({ markets }: { markets: FundedMarket[] }) {
  if (markets.length === 0) return <p>You have not funded a market yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">The markets you funded</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Funding</th>
            <th scope="col">Returned</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {markets.map((market) => (
            <tr key={market.marketId}>
              <th scope="row">
                <MarketLink marketId={market.marketId} question={market.question} />
              </th>
              <td data-label="Funding">{market.fundingMicro === null ? "-" : formatMicroCredits(market.fundingMicro)}</td>
              <td data-label="Returned">{market.returnedMicro === null ? "Not settled yet" : formatMicroCredits(market.returnedMicro)}</td>
              <td data-label="Status">{statusPill(market)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
