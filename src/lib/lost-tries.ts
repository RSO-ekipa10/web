import { useMemo, useRef } from "react";
import { ApiError, isOutcomeUnknown } from "../api/errors";

/** A change that failed. `unknown`: it may have been made all the same. */
export interface ChangeFailure {
  error: unknown;
  unknown: boolean;
}

/**
 * Judges the failed tries of changes that may be sent again. A try whose answer got lost may have gone through, and a
 * second one that is refused before the service looks at the thing itself (the gateway's limit, an overload, the session)
 * says nothing about the first. `change` names what was asked for: a doubt about one is none about another.
 */
export function useLostTries() {
  const doubt = useRef<string | null>(null);
  return useMemo(
    () => ({
      failed(change: string, error: unknown): ChangeFailure {
        const unknown = isOutcomeUnknown(error) || (doubt.current === change && error instanceof ApiError && error.refusedUnseen);
        doubt.current = unknown ? change : null;
        return { error, unknown };
      },
      /** The change went through, or another one that makes it history. */
      settled() {
        doubt.current = null;
      },
    }),
    [],
  );
}
