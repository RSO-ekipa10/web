import { ErrorResponse } from "oidc-client-ts";

/** Before the next try of a renewal somebody waits for. */
export const SHORT_PAUSES_MS = [1_000, 3_000];

/**
 * Before the next try of the renewal a minute ahead of the token's end. Nobody waits for it, so it may outlast a restart
 * of the identity provider.
 */
export const LONG_PAUSES_MS = [1_000, 3_000, 8_000, 15_000, 20_000];

// OAuth's own words for "not now", and Keycloak's while its database is away; every other error it names is a no.
const PASSING = new Set(["temporarily_unavailable", "server_error", "unknown_error"]);

/**
 * Whether the identity provider refused: the session is over and asking again cannot change it. No answer, a gateway's
 * error page or a provider that is still starting says nothing about the session.
 */
export const isRefusal = (error: unknown): boolean => error instanceof ErrorResponse && !PASSING.has(error.error ?? "");

/**
 * Tries again after each pause, shortened at random by up to half: a restart must not bring every browser back at once.
 * Ends early when `wanted` says that the session is gone by then (a sign-out, a sign-in in another way).
 */
export async function renewPatiently<T>(renew: () => Promise<T>, pausesMs: readonly number[], wanted: () => Promise<boolean>): Promise<T> {
  for (const pauseMs of pausesMs) {
    try {
      return await renew();
    } catch (error) {
      if (isRefusal(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pauseMs * (1 - Math.random() / 2)));
      if (!(await wanted())) throw error;
    }
  }
  return renew();
}
