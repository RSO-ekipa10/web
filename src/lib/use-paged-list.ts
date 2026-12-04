import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Page } from "../api/types";

/** Reads one page; cursor null is the first. Must keep its identity between renders (useCallback). */
export type FetchPage<T> = (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>;

export interface PagedList<T> {
  items: T[];
  /** The first page: on its way, shown, or failed. */
  phase: "loading" | "ready" | "error";
  /** Why the first page failed, or why the last "load more" failed while the earlier items stay. */
  error: unknown;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  /** Starts again from the first page, e.g. after something was added. */
  reload: () => void;
  /** Puts in an item the service changed, without reading the list again. */
  replaceItem: (matches: (item: T) => boolean, next: T) => void;
}

interface State<T> {
  items: T[];
  cursor: string | null;
  phase: PagedList<T>["phase"];
  error: unknown;
  loadingMore: boolean;
  /** Bumped by reload(); the effect reads the first page again for every round. */
  round: number;
}

type Action<T> =
  | { type: "reload" }
  | { type: "first-page"; page: Page<T> }
  | { type: "first-page-failed"; error: unknown }
  | { type: "more" }
  | { type: "next-page"; page: Page<T> }
  | { type: "next-page-failed"; error: unknown }
  | { type: "replace"; matches: (item: T) => boolean; next: T };

function fresh<T>(round: number): State<T> {
  return { items: [], cursor: null, phase: "loading", error: null, loadingMore: false, round };
}

function reduce<T>(state: State<T>, action: Action<T>): State<T> {
  switch (action.type) {
    case "reload":
      return fresh<T>(state.round + 1);
    case "first-page":
      return { ...state, items: action.page.items, cursor: action.page.nextCursor, phase: "ready", error: null };
    case "first-page-failed":
      return { ...state, phase: "error", error: action.error };
    case "more":
      return { ...state, loadingMore: true, error: null };
    case "next-page":
      return { ...state, items: [...state.items, ...action.page.items], cursor: action.page.nextCursor, loadingMore: false };
    case "next-page-failed":
      return { ...state, error: action.error, loadingMore: false };
    case "replace":
      return { ...state, items: state.items.map((item) => (action.matches(item) ? action.next : item)) };
  }
}

/**
 * A list the API hands out page by page with an opaque cursor. Each round (the first page and every "load more" after
 * it) shares one AbortController: leaving the page or reloading cancels whatever is still on its way, so a late page of
 * an old round never lands in the new list. A parent that wants other filters gives the component a new key.
 */
export function usePagedList<T>(fetchPage: FetchPage<T>): PagedList<T> {
  const [state, dispatch] = useReducer(reduce<T>, 0, fresh<T>);
  const round = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    round.current = controller;
    fetchPage(null, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) dispatch({ type: "first-page", page });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) dispatch({ type: "first-page-failed", error });
      },
    );
    return () => controller.abort();
  }, [fetchPage, state.round]);

  const { cursor, loadingMore } = state;
  const loadMore = useCallback(() => {
    const controller = round.current;
    if (cursor === null || loadingMore || controller === null) return;
    dispatch({ type: "more" });
    fetchPage(cursor, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) dispatch({ type: "next-page", page });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) dispatch({ type: "next-page-failed", error });
      },
    );
  }, [cursor, loadingMore, fetchPage]);

  const reload = useCallback(() => dispatch({ type: "reload" }), []);
  const replaceItem = useCallback((matches: (item: T) => boolean, next: T) => dispatch({ type: "replace", matches, next }), []);

  return { items: state.items, phase: state.phase, error: state.error, hasMore: cursor !== null, loadingMore, loadMore, reload, replaceItem };
}
