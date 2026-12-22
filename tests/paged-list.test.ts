import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Page } from "../src/api/types";
import { usePagedList } from "../src/lib/use-paged-list";

interface Call {
  cursor: string | null;
  signal: AbortSignal;
  answer: (page: Page<string>) => void;
  fail: (error: unknown) => void;
}

/** A fetchPage whose answers the test hands out one call at a time. */
function pages() {
  const calls: Call[] = [];
  const fetchPage = vi.fn(
    (cursor: string | null, signal: AbortSignal) =>
      new Promise<Page<string>>((answer, fail) => {
        calls.push({ cursor, signal, answer, fail });
      }),
  );
  const call = (index: number): Call => {
    const found = calls[index];
    if (!found) throw new Error(`no call ${index}`);
    return found;
  };
  return { fetchPage, call };
}

/** Answers a call inside act, so React applies what the hook's .then dispatches. */
const settle = (step: () => void) =>
  act(() => {
    step();
    return Promise.resolve();
  });

describe("a paged list", () => {
  it("reads the first page, then the next one with its cursor, until there is none", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    expect(result.current.phase).toBe("loading");

    await settle(() => call(0).answer({ items: ["a"], nextCursor: "c-2" }));
    expect(result.current).toMatchObject({ phase: "ready", items: ["a"], hasMore: true });

    act(() => result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);
    // A second click while the page is on its way sends nothing.
    act(() => result.current.loadMore());
    expect(call(1).cursor).toBe("c-2");
    expect(fetchPage).toHaveBeenCalledTimes(2);

    await settle(() => call(1).answer({ items: ["b"], nextCursor: null }));
    expect(result.current).toMatchObject({ items: ["a", "b"], hasMore: false, loadingMore: false });
    act(() => result.current.loadMore());
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("keeps the items when a later page fails, and clears the error on the next try", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    await settle(() => call(0).answer({ items: ["a"], nextCursor: "c-2" }));

    act(() => result.current.loadMore());
    await settle(() => call(1).fail(new Error("down")));
    expect(result.current).toMatchObject({ phase: "ready", items: ["a"], hasMore: true, loadingMore: false });
    expect(result.current.error).toEqual(new Error("down"));

    act(() => result.current.loadMore());
    expect(result.current.error).toBeNull();
  });

  it("drops a page of the old round when the list is read again", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    await settle(() => call(0).answer({ items: ["a"], nextCursor: "c-2" }));
    act(() => result.current.loadMore());

    act(() => result.current.reload());
    expect(call(1).signal.aborted).toBe(true);
    await settle(() => call(1).answer({ items: ["late"], nextCursor: null }));
    await settle(() => call(2).answer({ items: ["fresh"], nextCursor: null }));

    expect(result.current.items).toEqual(["fresh"]);
  });

  it("drops a first page of the old round that comes after the new one", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    act(() => result.current.reload());
    await settle(() => call(1).answer({ items: ["fresh"], nextCursor: null }));
    await settle(() => call(0).answer({ items: ["late"], nextCursor: "c-2" }));

    expect(result.current).toMatchObject({ items: ["fresh"], hasMore: false });
  });

  it("reports a failed first page and starts over on reload", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    await settle(() => call(0).fail(new Error("down")));
    expect(result.current.phase).toBe("error");

    act(() => result.current.reload());
    expect(result.current.phase).toBe("loading");
    await settle(() => call(1).answer({ items: ["a"], nextCursor: null }));
    expect(result.current.phase).toBe("ready");
  });

  it("cancels what is on its way when the page leaves, and ignores the answer", async () => {
    const { fetchPage, call } = pages();
    const { result, unmount } = renderHook(() => usePagedList(fetchPage));
    unmount();
    expect(call(0).signal.aborted).toBe(true);
    await settle(() => call(0).fail(new DOMException("left", "AbortError")));
    expect(result.current.phase).toBe("loading");
  });

  it("replaces an item in place", async () => {
    const { fetchPage, call } = pages();
    const { result } = renderHook(() => usePagedList(fetchPage));
    await settle(() => call(0).answer({ items: ["a", "b"], nextCursor: null }));
    act(() => result.current.replaceItem((item) => item === "b", "B"));
    expect(result.current.items).toEqual(["a", "B"]);
  });
});
