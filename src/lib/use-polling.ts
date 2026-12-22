import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/errors";

export interface PollOptions<T> {
  /** One read. Keep it stable (useCallback): a new function starts the polling over. */
  load: (signal: AbortSignal) => Promise<T>;
  /** True once the value can no longer change. */
  isDone: (value: T) => boolean;
  intervalMs: number;
  /** Reads before the page stops on its own and offers "check again". */
  maxAttempts: number;
  /** False reads nothing, e.g. for a value that was final from the start. */
  enabled?: boolean;
}

export interface PollState<T> {
  /** The latest value read. */
  data: T | null;
  /** Why the latest read failed. Polling goes on after a failure that may pass and ends after any other. */
  error: unknown;
  done: boolean;
  /** maxAttempts reads went by and the value is still not final. */
  timedOut: boolean;
}

const START = { data: null, error: null, done: false, timedOut: false };

/** No answer at all, or one that asks to come back (429, 502 to 504): the next read may work. */
export const mayPass = (error: unknown): error is ApiError => error instanceof ApiError && (error.isNetworkError || error.isRetryable);

/**
 * Reads a resource until it is final: a deposit after the buyer is back from the payment page, a withdrawal under way.
 * A read that failed in a way that may pass is retried after the interval or the Retry-After of the answer, whichever is
 * longer; any other failure (a 404, a 403) ends the polling. checkNow() starts a new round.
 */
export function usePolling<T>({ load, isDone, intervalMs, maxAttempts, enabled = true }: PollOptions<T>): PollState<T> & { checkNow: () => void } {
  const [state, setState] = useState<PollState<T>>(START);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (change: Partial<PollState<T>>) => setState((previous) => ({ ...previous, ...change }));

    function readAgain(reads: number, waitMs: number, change: Partial<PollState<T>>) {
      if (reads >= maxAttempts) {
        update({ ...change, timedOut: true });
        return;
      }
      update(change);
      timer = setTimeout(() => void read(reads + 1), waitMs);
    }

    async function read(reads: number): Promise<void> {
      let value: T;
      try {
        value = await load(controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (mayPass(error)) readAgain(reads, Math.max(intervalMs, (error.retryAfterSeconds ?? 0) * 1000), { error });
        else update({ error });
        return;
      }
      if (controller.signal.aborted) return;
      if (isDone(value)) setState({ data: value, error: null, done: true, timedOut: false });
      else readAgain(reads, intervalMs, { data: value, error: null });
    }

    void read(1);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, isDone, intervalMs, maxAttempts, enabled, round]);

  const checkNow = useCallback(() => {
    setState((previous) => ({ ...previous, error: null, timedOut: false }));
    setRound((value) => value + 1);
  }, []);

  return { ...state, checkNow };
}
