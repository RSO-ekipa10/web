import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { listMarkets } from "../../api/markets";
import type { Market } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { Icon } from "../../components/Icon";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatCredits, formatRelative } from "../../lib/format";
import { usePagedList } from "../../lib/use-paged-list";
import { currentOrganization, useCurrentSuspended, useOrganizations } from "../../organizations/OrganizationsContext";
import { CreateMarketForm } from "./CreateMarketForm";
import { MarketStatusPill } from "./MarketVisuals";
import { tradingEnded } from "./wording";

/**
 * The organization's markets from the markets service, newest first. A trader sees the open, closed and resolved ones; a
 * tenant admin sees every market and makes new ones. Prices come with market-data later.
 */
export function MarketsPage() {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const [making, setMaking] = useState(false);
  // A new market goes into the session's organization; with several, the name says which one that is.
  const organization = currentOrganization(organizations, user?.tenantId);
  const suspended = useCurrentSuspended();
  const formOpen = isAdmin && making && !suspended;

  // The form takes the place of the button that opened it; once it closes, the focus goes back there.
  const makeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(formOpen);
  useEffect(() => {
    if (wasOpen.current && !formOpen) makeButton.current?.focus();
    wasOpen.current = formOpen;
  }, [formOpen]);

  return (
    <section>
      <div className="page-header">
        <h1>Markets</h1>
        {isAdmin && !formOpen ? (
          <div className="page-actions">
            <button type="button" className="button" ref={makeButton} disabled={suspended} onClick={() => setMaking(true)}>
              <Icon name="plus" />
              Make a market
            </button>
          </div>
        ) : null}
      </div>
      {organization ? <p className="page-lede">{`Markets of ${organization.name}`}</p> : null}
      {isAdmin && suspended ? <p className="hint">No new markets while the organization is suspended.</p> : null}
      {formOpen ? <CreateMarketForm onCancel={() => setMaking(false)} /> : null}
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
    return (
      <div className="empty">
        <p>{isAdmin ? "No markets yet. Make the first one, then open it so the members can trade." : "No market is open in your organization yet."}</p>
      </div>
    );
  }
  return (
    <>
      <div className="table-wrap">
        <table className="market-table">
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
                  <Link className="market-link" to={`/markets/${market.id}`}>
                    {market.question}
                  </Link>
                </th>
                <td data-label="Status">
                  <MarketStatusPill market={market} />
                </td>
                <td data-label="Trading closes">
                  <Time value={market.closeTime} />
                  {market.status === "open" && !tradingEnded(market) ? <span className="cell-note">{formatRelative(market.closeTime)}</span> : null}
                </td>
                {isAdmin ? <td data-label="Funding">{formatCredits(market.fundingAmount)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more markets" />
    </>
  );
}
