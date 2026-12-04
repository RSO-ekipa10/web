import type { PagedList } from "../lib/use-paged-list";
import { ProblemDisplay } from "./ProblemDisplay";
import { StatusMessage } from "./StatusMessage";

interface ListFooterProps {
  list: Pick<PagedList<unknown>, "phase" | "error" | "hasMore" | "loadingMore" | "loadMore">;
  /** The rest of the list in words, e.g. "more members". */
  what: string;
}

/** Below a paged table: "load more", its progress, and why the next page did not come (the rows above stay). */
export function ListFooter({ list, what }: ListFooterProps) {
  const nextPageFailed = list.phase === "ready" && list.error !== null;
  return (
    <div className="list-footer">
      {nextPageFailed ? <ProblemDisplay error={list.error} heading={`Could not load ${what}`} /> : null}
      {list.loadingMore ? <StatusMessage>Loading {what}...</StatusMessage> : null}
      {list.hasMore ? (
        <button type="button" className="button button-quiet" disabled={list.loadingMore} onClick={list.loadMore}>
          Load {what}
        </button>
      ) : null}
    </div>
  );
}
