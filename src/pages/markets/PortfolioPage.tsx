import { Link } from "react-router";
import type { FundedMarket, MarketStatus, PortfolioPosition } from "../../api/trading";
import { useAuth } from "../../auth/AuthContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatCreditsLikeBalance, formatMicroCredits } from "../../lib/format";
import { formatShares } from "../../lib/units";
import { usePortfolio } from "../use-portfolio";
import { TRADING_ENDED_LABEL, tradingEnded } from "./wording";

const STATUS_LABELS: Record<MarketStatus, string> = { funded: "Opening", open: "Open", closed: "Closed", resolved: "Resolved" };

/** Trading's status of a market, or "Trading ended" past its close time; the funded markets come without one. */
function statusPill({ status, closeTime = null }: { status: MarketStatus | null; closeTime?: string | null }) {
  if (tradingEnded({ status, closeTime })) return <span className="pill pill-ended">{TRADING_ENDED_LABEL}</span>;
  return <span className={`pill pill-${status === "funded" ? "opening" : (status ?? "unknown")}`}>{status === null ? "Unknown yet" : STATUS_LABELS[status]}</span>;
}

/** The market's page; a market trading has not learnt yet has no question, so its id stands in. */
const questionOf = (market: { question: string | null; marketId: string }) => (
  <Link className="market-link" to={`/markets/${market.marketId}`}>
    {market.question ?? <code>{market.marketId}</code>}
  </Link>
);

/**
 * What the user holds in the organization of the session (GET /v1/trading/portfolio): the balance, what may be
 * withdrawn, the markets with shares and, for a tenant admin, the markets funded. Prices come from market-data later.
 */
export function PortfolioPage() {
  const { user } = useAuth();
  const { portfolio, error, loading, reload } = usePortfolio();
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;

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
          </dl>
          <h2>Your markets</h2>
          <Positions positions={portfolio.positions} />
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

function Positions({ positions }: { positions: PortfolioPosition[] }) {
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
    <div className="table-wrap">
      <table>
        <caption className="sr-only">The markets you hold shares in</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">YES shares</th>
            <th scope="col">NO shares</th>
            <th scope="col">Status</th>
            <th scope="col">Closes</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((position) => (
            <tr key={position.marketId}>
              <th scope="row">{questionOf(position)}</th>
              <td data-label="YES shares" className={position.yesMicro > 0 ? "shares-yes" : "shares-none"}>
                {formatShares(position.yesMicro)}
              </td>
              <td data-label="NO shares" className={position.noMicro > 0 ? "shares-no" : "shares-none"}>
                {formatShares(position.noMicro)}
              </td>
              <td data-label="Status">{statusPill(position)}</td>
              <td data-label="Closes">{position.closeTime ? <Time value={position.closeTime} /> : "-"}</td>
            </tr>
          ))}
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
              <th scope="row">{questionOf(market)}</th>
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
