import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";

export interface BalanceSignal {
  /** Grows by one on every refresh(); readers of the portfolio use it as a reason to read again. */
  version: number;
  refresh: () => void;
}

// Outside the signed-in layout (tests of a single page) nothing listens, so refresh does nothing.
const BalanceContext = createContext<BalanceSignal>({ version: 0, refresh: () => undefined });

/** Lets a page that moved credits (a deposit, a withdrawal) tell the header and the other readers to read again. */
export function BalanceProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  const signal = useMemo(() => ({ version, refresh }), [version, refresh]);
  return <BalanceContext.Provider value={signal}>{children}</BalanceContext.Provider>;
}

export const useBalanceSignal = (): BalanceSignal => useContext(BalanceContext);
