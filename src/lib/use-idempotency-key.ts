import { useCallback, useRef } from "react";
import { ApiError, isOutcomeUnknown } from "../api/errors";
import { newIdempotencyKey } from "./ids";

interface Attempt {
  key: string;
  /** A try under this key ended without a known outcome, and no later answer has settled it. */
  open: boolean;
}

/**
 * One Idempotency-Key per attempt. keyFor(signature) when the user submits, done(error?) when the request ended.
 *
 * A signature holds what the request asks for, e.g. "deposit:1250": the same signature is the same request. Its key stays
 * after an answer that leaves the outcome unknown (ApiError.outcomeUnknown) and after one that asks for the same request
 * later (429, 503). The service then finishes the first try instead of starting a second deposit or purchase. Any other
 * answer settles the attempt, and the next submit gets a new key; so does a request that differs.
 *
 * done() settles only the attempt of the last keyFor: a refusal of another amount in between does not forget an earlier
 * amount whose answer was lost. It returns whether the outcome of that attempt is unknown, which a repeat does not change
 * when it is refused before the service looked for the first try. `scope` names the form, so two forms never share a key.
 */
export function useIdempotencyKey(scope: string) {
  const memory = useRef({ attempts: new Map<string, Map<string, Attempt>>(), last: new Map<string, string>() });

  const keyFor = useCallback(
    (signature: string): string => {
      const { attempts, last } = memory.current;
      const kept = attempts.get(scope) ?? new Map<string, Attempt>();
      attempts.set(scope, kept);
      last.set(scope, signature);
      const attempt = kept.get(signature) ?? { key: newIdempotencyKey(), open: false };
      kept.set(signature, attempt);
      return attempt.key;
    },
    [scope],
  );

  const done = useCallback(
    (error?: unknown): boolean => {
      const { attempts, last } = memory.current;
      const kept = attempts.get(scope);
      const signature = last.get(scope);
      const attempt = signature === undefined ? undefined : kept?.get(signature);
      if (kept === undefined || signature === undefined || attempt === undefined) return false;
      const refusal = error instanceof ApiError ? error : null;
      attempt.open = error !== undefined && (isOutcomeUnknown(error) || (attempt.open && refusal !== null && refusal.refusedUnseen));
      if (!attempt.open && !refusal?.isRetryable) kept.delete(signature);
      return attempt.open;
    },
    [scope],
  );

  return { keyFor, done };
}
