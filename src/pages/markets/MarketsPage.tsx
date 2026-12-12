import { useCallback, useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { listMarkets } from "../../api/markets";
import type { Market } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatCredits } from "../../lib/format";
import { usePagedList } from "../../lib/use-paged-list";
import { CreateMarketForm } from "./CreateMarketForm";
import { marketStatusText } from "./wording";

/**
 * The organization's markets from the markets service, newest first. A trader sees the open, closed and resolved ones; a
 * tenant admin sees every market and makes new ones. Prices come with market-data later.
 */
export function MarketsPage() {
  const { user } = useAuth();
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const [making, setMaking] = useState(false);

  return (
    <section>
      <h1>Markets</h1>
      {isAdmin ? (
        making ? (
          <CreateMarketForm />
        ) : (
          <div className="actions">
            <button type="button" className="button" onClick={() => setMaking(true)}>
              Make a market
            </button>
          </div>
        )
      ) : null}
      <MarketList isAdmin={isAdmin} />
    </section>
  );
}

function MarketList({ isAdmin }: { isAdmin: boolean }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listMarkets(api, cursor, signal), [api]);
  const list = usePagedList<Market>(fetchPage);

  if (list.phase === "loading") return <StatusMessage>Loading the markets...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the markets" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) {
    return <p>{isAdmin ? "No markets yet. Make the first one, then open it so the members can trade." : "No market is open in your organization yet."}</p>;
  }
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Markets of the organization</caption>
          <thead>
            <tr>
              <th scope="col">Question</th>
              <th scope="col">Status</th>
              <th scope="col">Trading closes</th>
              {isAdmin ? <th scope="col">Funding</th> : null}
            </tr>
          </thead>
          <tbody>
            {list.items.map((market) => (
              <tr key={market.id}>
                <th scope="row">
                  <Link to={`/markets/${market.id}`}>{market.question}</Link>
                </th>
                <td>{marketStatusText(market)}</td>
                <td>
                  <Time value={market.closeTime} />
                </td>
                {isAdmin ? <td>{formatCredits(market.fundingAmount)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more markets" />
    </>
  );
}
