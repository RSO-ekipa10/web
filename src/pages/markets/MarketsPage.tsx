import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PricedStatus } from "../../api/market-data";
import { MARKET_STATUSES } from "../../api/markets";
import type { Market, MarketStatus } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { Icon } from "../../components/Icon";
import { formatCredits, formatMicro } from "../../lib/format";
import { formatPrice } from "../../lib/units";
import { currentOrganization, useCurrentSuspended, useOrganizations } from "../../organizations/OrganizationsContext";
import { CreateMarketForm } from "./CreateMarketForm";
import { MarketList, MarketTable } from "./MarketTable";
import type { Column } from "./MarketTable";
import { usePricedRows, useUnopenedMarkets } from "./use-market-rows";
import type { MarketRow } from "./use-market-rows";
import { MARKET_STATUS_LABELS } from "./wording";

type Filter = "all" | MarketStatus;
const ADMIN_FILTERS: readonly Filter[] = ["all", ...MARKET_STATUSES];
const TRADER_FILTERS: readonly Filter[] = ["all", "open", "closed", "resolved"];

/**
 * The organization's markets, newest first: the open, closed and resolved ones with their YES price and what was traded.
 * A tenant admin also sees the drafts and the markets being opened, and makes new ones.
 */
export function MarketsPage() {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  const isAdmin = user?.roles.includes("tenant-admin") ?? false;
  const [making, setMaking] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  // Another round reads the lists again.
  const [round, setRound] = useState(0);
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

  const showDrafts = () => {
    setFilter("draft");
    setRound((value) => value + 1);
  };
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
      {formOpen ? <CreateMarketForm onCancel={() => setMaking(false)} onOutcomeUnknown={showDrafts} /> : null}
      <div className="field market-filter">
        <label htmlFor="market-filter">Show</label>
        <select id="market-filter" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
          {(isAdmin ? ADMIN_FILTERS : TRADER_FILTERS).map((value) => (
            <option key={value} value={value}>
              {FILTER_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <p className="hint">A YES price of 0.70 means the traders think YES is about 70 % likely. A NO share costs the rest of one credit.</p>
      <MarketLists key={`${filter}#${round}`} filter={filter} isAdmin={isAdmin} />
    </section>
  );
}

const FILTER_LABELS: Readonly<Record<Filter, string>> = { all: "All markets", ...MARKET_STATUS_LABELS };

function MarketLists({ filter, isAdmin }: { filter: Filter; isAdmin: boolean }) {
  if (filter === "draft" || filter === "opening") return <UnopenedMarkets status={filter} emptyText={filter === "draft" ? "There are no drafts." : "No market is being opened."} />;
  if (filter !== "all") return <PricedMarkets status={filter} emptyText={`There are no ${filter} markets.`} />;
  if (!isAdmin) return <PricedMarkets emptyText="No market is open in your organization yet." />;
  return (
    <>
      <UnopenedMarkets status="draft" />
      <UnopenedMarkets status="opening" />
      <PricedMarkets emptyText="No market has been opened yet. Make a draft, then open it so the members can trade." />
    </>
  );
}

const UNOPENED = { draft: "drafts", opening: "markets being opened" } as const;

const FUNDING: readonly Column<Market>[] = [{ label: "Funding", value: (market) => formatCredits(market.fundingAmount) }];

/** Without an `emptyText` the list says nothing while it loads or when it is empty: it stands above the main one. */
function UnopenedMarkets({ status, emptyText }: { status: keyof typeof UNOPENED; emptyText?: string }) {
  const list = useUnopenedMarkets(status);
  const what = UNOPENED[status];
  if (emptyText === undefined && (list.phase === "loading" || (list.phase === "ready" && list.items.length === 0))) return null;
  return (
    <MarketList list={list} what={what}>
      {list.items.length === 0 ? <Empty>{emptyText}</Empty> : <MarketTable caption={status === "draft" ? "Drafts" : "Markets being opened"} rows={list.items} columns={FUNDING} />}
    </MarketList>
  );
}

const PRICES: readonly Column<MarketRow>[] = [
  { label: "YES price", value: ({ trading }) => (trading ? formatPrice(trading.priceYesMicro) : "-") },
  { label: "Traded", value: ({ trading }) => (trading ? `${formatMicro(trading.volumeMicro)} credits` : "-") },
];

function PricedMarkets({ status, emptyText }: { status?: PricedStatus; emptyText: string }) {
  const list = usePricedRows(status);
  const withoutPrices = list.items.some((row) => row.trading === null);
  return (
    <MarketList list={list} what={status ? `${status} markets` : "markets"}>
      {withoutPrices ? (
        <div className="notice-box" role="status">
          <p>The prices are not available right now, so the list comes without them. You can still open every market.</p>
          <button type="button" className="button button-quiet" onClick={list.reload}>
            Read the prices again
          </button>
        </div>
      ) : null}
      {list.items.length > 0 ? (
        <MarketTable caption="Markets of the organization" rows={list.items} columns={withoutPrices ? [] : PRICES} />
      ) : list.hasMore ? null : (
        <Empty>{emptyText}</Empty>
      )}
    </MarketList>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
    </div>
  );
}
