import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Market } from "../../api/markets";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { formatRelative } from "../../lib/format";
import type { PagedList } from "../../lib/use-paged-list";
import { MarketStatusPill } from "./MarketVisuals";
import { tradingEnded } from "./wording";

type Row = Pick<Market, "id" | "question" | "status" | "closeTime" | "outcome">;

/** A column of one list only, after the question, the status and the close time. */
export interface Column<T> {
  label: string;
  value: (row: T) => ReactNode;
}

interface MarketTableProps<T> {
  /** Names the table for screen readers. */
  caption: string;
  rows: readonly T[];
  columns: readonly Column<T>[];
}

export function MarketTable<T extends Row>({ caption, rows, columns }: MarketTableProps<T>) {
  return (
    <div className="table-wrap">
      <table className="market-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">Status</th>
            <th scope="col">Trading closes</th>
            {columns.map(({ label }) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <Link className="market-link" to={`/markets/${row.id}`}>
                  {row.question}
                </Link>
              </th>
              <td data-label="Status">
                <MarketStatusPill market={row} />
              </td>
              <td data-label="Trading closes">
                <Time value={row.closeTime} />
                {row.status === "open" && !tradingEnded(row) ? <span className="cell-note">{formatRelative(row.closeTime)}</span> : null}
              </td>
              {columns.map(({ label, value }) => (
                <td key={label} data-label={label}>
                  {value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface MarketListProps<T> {
  list: PagedList<T>;
  /** The markets of the list in words, e.g. "open markets". */
  what: string;
  /** The table and "load more", once the first page is there. */
  children: ReactNode;
}

/** What every list of markets does around its table: the first page on its way or failed, and the next page. */
export function MarketList<T>({ list, what, children }: MarketListProps<T>) {
  if (list.phase === "loading") return <StatusMessage>Loading the {what}...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading={`Could not load the ${what}`} />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  return (
    <>
      {children}
      <ListFooter list={list} what={`more ${what}`} />
    </>
  );
}
