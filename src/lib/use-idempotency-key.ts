import { useCallback, useRef } from "react";
import { ApiError, isOutcomeUnknown } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { isUuid, newIdempotencyKey } from "./ids";

/** How long a key is used, from its first request on: well within the week after which trading forgets it. */
export const KEY_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** How many attempts of one form outlive the page. */
export const MOST_STORED = 5;
/** How far ahead a stored time may be: a clock that was set back a little must not cost a key. */
const CLOCK_SLACK_MS = 60_000;

interface Attempt {
  key: string;
  /** A try under this key ended without a known outcome, and no later answer has settled it. */
  open: boolean;
  /** When the first request under this key was sent. */
  at: number;
}

/** What a page knows of one form's attempts. */
interface PageMemory {
  kept: Map<string, Attempt>;
  /** The kept ones that had to make room in the storage. */
  displaced: Set<string>;
  /** Of the last keyFor; `again`: an earlier request has gone out under this key. */
  last: { signature: string; attempt: Attempt; again: boolean } | null;
}

const isUsable = ({ at }: Attempt): boolean => Date.now() - at < KEY_LIFETIME_MS;

/** The stored attempts by signature, oldest first. Anyone can edit the storage, so whatever has another shape is left out. */
function readStored(name: string | null): Map<string, Attempt> {
  const attempts = new Map<string, Attempt>();
  if (name === null) return attempts;
  let stored: unknown;
  try {
    stored = JSON.parse(sessionStorage.getItem(name) ?? "[]");
  } catch {
    // Storage turned off, or not JSON.
    return attempts;
  }
  for (const item of Array.isArray(stored) ? (stored as unknown[]) : []) {
    if (typeof item !== "object" || item === null) continue;
    const { signature, key, open, at } = item as Record<string, unknown>;
    if (typeof signature !== "string" || typeof key !== "string" || !isUuid(key) || typeof open !== "boolean" || typeof at !== "number") continue;
    const attempt = { key, open, at };
    if (isUsable(attempt) && at <= Date.now() + CLOCK_SLACK_MS) attempts.set(signature, attempt);
  }
  return attempts;
}

/**
 * Changes what is stored. What an earlier change pushed out comes back when there is room again: of more than MOST_STORED
 * attempts the newest stay, and one known to have changed nothing goes before one that may have.
 */
function changeStored(name: string | null, { kept, displaced }: PageMemory, change: (stored: Map<string, Attempt>) => void): void {
  if (name === null) return;
  const stored = readStored(name);
  change(stored);
  const back = [...kept].filter(([signature, attempt]) => displaced.has(signature) && !stored.has(signature) && isUsable(attempt));
  const attempts = new Map([...back, ...stored]);
  displaced.clear();
  while (attempts.size > MOST_STORED) {
    const [first] = [...attempts].sort(([, a], [, b]) => Number(a.open) - Number(b.open));
    if (!first) break;
    attempts.delete(first[0]);
    displaced.add(first[0]);
  }
  try {
    if (attempts.size === 0) sessionStorage.removeItem(name);
    else sessionStorage.setItem(name, JSON.stringify(Array.from(attempts, ([signature, { key, open, at }]) => ({ signature, key, open, at }))));
  } catch {
    // Storage full or turned off: the attempts are kept as long as the page is.
  }
}

/**
 * One Idempotency-Key per attempt. keyFor(signature) when the user submits, done(error?) when the request ended.
 *
 * A signature holds what the request asks for, e.g. "deposit:1250": the same signature is the same request. Its key stays
 * after an answer that leaves the outcome unknown (ApiError.outcomeUnknown) and after one that asks for the same request
 * later (429, 503), also when a repeat is then refused before the service looks at the key, for a session that ended for
 * instance. The service then finishes the first try instead of starting a second deposit or purchase. Any other answer
 * settles the attempt, and the next submit gets a new key; so does a request that differs.
 *
 * done() settles only the attempt of the last keyFor: a refusal of another amount in between does not forget an earlier
 * amount whose answer was lost. It returns whether the outcome of that attempt is unknown, which a repeat does not change
 * when it is refused before the service looked for the first try. `scope` names the form, so two forms never share a key.
 *
 * The newest attempts also rest in the tab's sessionStorage, for this user in this organization only, so a reload does
 * not turn a repeat into a second request. A key is used for a day. A form that shows its open requests asks for them with
 * openSignatures() when it appears, checks with holds() that a repeat still goes under the first key, and drops one the
 * user gives up with forget().
 */
export function useIdempotencyKey(scope: string) {
  const { user } = useAuth();
  const name = user?.tenantId ? `chance.pending-key.${user.id}.${user.tenantId}.${scope}` : null;
  const place = name ?? scope;
  const memory = useRef(new Map<string, PageMemory>());

  const keyFor = useCallback(
    (signature: string): string => {
      // Read once: from then on the page itself knows better, also when the storage does not take a change.
      const page = memory.current.get(place) ?? { kept: readStored(name), displaced: new Set<string>(), last: null };
      memory.current.set(place, page);
      const known = page.kept.get(signature);
      const again = known !== undefined && isUsable(known);
      const attempt = again ? known : { key: newIdempotencyKey(), open: false, at: Date.now() };
      page.kept.set(signature, attempt);
      page.last = { signature, attempt, again };
      changeStored(name, page, (stored) => {
        // As the newest one, and open from here on for whoever reads it after a reload, which would lose the answer.
        stored.delete(signature);
        stored.set(signature, { ...attempt, open: true });
      });
      return attempt.key;
    },
    [name, place],
  );

  const done = useCallback(
    (error?: unknown): boolean => {
      const page = memory.current.get(place);
      if (!page?.last) return false;
      const { signature, attempt, again } = page.last;
      const refusal = error instanceof ApiError ? error : null;
      attempt.open = error !== undefined && (isOutcomeUnknown(error) || (attempt.open && refusal !== null && refusal.refusedUnseen));
      // A repeat refused before the service looked for the first try says nothing about that one, which may be waiting there.
      const settled = !attempt.open && !refusal?.isRetryable && !(again && refusal?.refusedUnseen);
      if (settled && page.kept.get(signature) === attempt) page.kept.delete(signature);
      changeStored(name, page, (stored) => {
        // The answer may come after the form is gone, and a later form may have dropped this attempt or begun another.
        if (stored.get(signature)?.key !== attempt.key) return;
        if (settled) stored.delete(signature);
        else stored.set(signature, attempt);
      });
      return attempt.open;
    },
    [name, place],
  );

  /** The attempts in the storage whose outcome is unknown, oldest first: one that is under way counts. */
  const openSignatures = useCallback((): string[] => Array.from(readStored(name)).flatMap(([signature, { open }]) => (open ? [signature] : [])), [name]);

  /** Whether keyFor(signature) would give the key of an earlier request. */
  const holds = useCallback(
    (signature: string): boolean => {
      const attempt = (memory.current.get(place)?.kept ?? readStored(name)).get(signature);
      return attempt !== undefined && isUsable(attempt);
    },
    [name, place],
  );

  const forget = useCallback(
    (signature: string): void => {
      const page = memory.current.get(place) ?? { kept: new Map<string, Attempt>(), displaced: new Set<string>(), last: null };
      page.kept.delete(signature);
      changeStored(name, page, (stored) => void stored.delete(signature));
    },
    [name, place],
  );

  return { keyFor, done, openSignatures, holds, forget };
}
