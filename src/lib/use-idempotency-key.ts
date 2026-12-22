import { useCallback, useRef } from "react";
import { ApiError } from "../api/errors";
import { newIdempotencyKey } from "./ids";

/** Unsettled attempts kept per form; the oldest goes first. */
const MAX_ATTEMPTS = 5;

interface Attempt {
  /** What the request holds, e.g. "deposit:1250": the same signature is the same request. */
  signature: string;
  key: string;
}

/**
 * Whether a request may have gone through although it failed. Only a refusal (4xx) says it did not: a 504 is the gateway
 * that stopped waiting, any other 5xx can come after the change was made, and a 2xx nobody could read went through.
 */
export function outcomeOpen(error: unknown): boolean {
  // Anything that is not an ApiError carries no answer of the service, so keeping the key is the safe side.
  return !(error instanceof ApiError) || error.isRetryable || error.status < 400 || error.status >= 500;
}

/**
 * One Idempotency-Key per attempt. keyFor(signature) when the user submits, done(error?) when the request ended.
 *
 * The key stays while the same request is sent again after an answer that leaves its outcome open: no answer at all, a
 * 5xx or a 429. The service then finishes the first try instead of starting a second deposit or withdrawal. Any other
 * answer settles the attempt, and the next submit gets a new key; so does a request that differs.
 *
 * Up to five unsettled attempts are kept per form, and done() settles only the one of the last keyFor: a refusal of
 * another amount in between does not forget an earlier amount whose answer was lost. `scope` names the form, so two
 * forms never share a key.
 */
export function useIdempotencyKey(scope: string) {
  const memory = useRef({ attempts: new Map<string, Attempt[]>(), last: new Map<string, string>() });

  const keyFor = useCallback(
    (signature: string): string => {
      const { attempts, last } = memory.current;
      const kept = attempts.get(scope) ?? [];
      last.set(scope, signature);
      const known = kept.find((attempt) => attempt.signature === signature);
      if (known) return known.key;
      const attempt = { signature, key: newIdempotencyKey() };
      attempts.set(scope, [...kept, attempt].slice(-MAX_ATTEMPTS));
      return attempt.key;
    },
    [scope],
  );

  const done = useCallback(
    (error?: unknown) => {
      const { attempts, last } = memory.current;
      const signature = last.get(scope);
      if (signature === undefined) return;
      if (error !== undefined && outcomeOpen(error)) return;
      attempts.set(
        scope,
        (attempts.get(scope) ?? []).filter((attempt) => attempt.signature !== signature),
      );
    },
    [scope],
  );

  return { keyFor, done };
}
