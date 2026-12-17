import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

export interface BalanceSignal {
  /** Grows by one on every refresh(); readers of the portfolio use it as a reason to read again. */
  version: number;
  refresh: () => void;
  /**
   * refresh() now and again after growing pauses (about 15 s in all) until a reader sees another balance. For credits
   * that trading applies from another service's event, a moment after that service answered: a deposit, a resolution.
   */
  refreshUntilChanged: () => void;
  /** Each reader of the portfolio reports the balance it read. */
  seen: (balanceMicro: number) => void;
}

/** Pauses between the reads of refreshUntilChanged(): reads at 0, 0.5, 1.5, 3.5, 7.5 and 15 s. */
export const BALANCE_RECHECK_PAUSES_MS: readonly number[] = [500, 1000, 2000, 4000, 7500];

// Outside the signed-in layout (tests of a single page) nothing listens, so refresh does nothing.
const BalanceContext = createContext<BalanceSignal>({ version: 0, refresh: () => undefined, refreshUntilChanged: () => undefined, seen: () => undefined });

interface Watch {
  /** The balance shown when the watch began; null when nothing had been read yet, then the first answer sets it. */
  from: number | null;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Lets a page that moved credits (a deposit, a withdrawal) tell the header and the other readers to read again. */
export function BalanceProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  const last = useRef<number | null>(null);
  const watch = useRef<Watch | null>(null);

  const stop = useCallback(() => {
    clearTimeout(watch.current?.timer);
    watch.current = null;
  }, []);

  const seen = useCallback(
    (balanceMicro: number) => {
      last.current = balanceMicro;
      const current = watch.current;
      if (current === null) return;
      if (current.from === null) current.from = balanceMicro;
      else if (balanceMicro !== current.from) stop();
    },
    [stop],
  );

  const refreshUntilChanged = useCallback(() => {
    stop();
    const current: Watch = { from: last.current, timer: undefined };
    watch.current = current;
    let step = 0;
    const tick = () => {
      if (watch.current !== current) return;
      refresh();
      const pause = BALANCE_RECHECK_PAUSES_MS[step];
      step += 1;
      // The answer to the last read may still change the balance shown; nothing waits for it any more.
      if (pause === undefined) watch.current = null;
      else current.timer = setTimeout(tick, pause);
    };
    tick();
  }, [refresh, stop]);

  useEffect(() => stop, [stop]);

  const signal = useMemo(() => ({ version, refresh, refreshUntilChanged, seen }), [version, refresh, refreshUntilChanged, seen]);
  return <BalanceContext.Provider value={signal}>{children}</BalanceContext.Provider>;
}

export const useBalanceSignal = (): BalanceSignal => useContext(BalanceContext);
