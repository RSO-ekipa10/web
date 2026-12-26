import { SHARE_TOKEN_PATTERN } from "../api/markets";

/** The page of a share link, /share#<token>. The browser sends no server what follows the "#". */
export const SHARE_PATH = "/share";

export const SHARE_READY_PATH = "/share/ready";

/** Where "Skip to the content" leads on every page. On the link's page it is the one fragment that is no share link. */
export const CONTENT_ANCHOR = "#main";

/**
 * Where a join with a share link ends, once the session is in the new organization. Neither id is a secret; the
 * organization is there to tell when the session is in another one after all.
 */
export const readyPath = (organization: string, marketId: string): string => `${SHARE_READY_PATH}?${new URLSearchParams({ organization, market: marketId }).toString()}`;

/** The token in a fragment, "#" included or not; null when it is missing or cut off. */
export function tokenIn(fragment: string): string | null {
  const text = fragment.replace(/^#/, "");
  return SHARE_TOKEN_PATTERN.test(text) ? text : null;
}

// The token is a secret, so it rests in this tab's storage only and no longer than ShareLinkContext.tsx needs it there.
const RESTING_KEY = "chance.share-link";

export function restToken(token: string): void {
  try {
    sessionStorage.setItem(RESTING_KEY, token);
  } catch {
    // Storage turned off: after a sign-in the link has to be opened once more.
  }
}

export function restingToken(): string | null {
  try {
    return tokenIn(sessionStorage.getItem(RESTING_KEY) ?? "");
  } catch {
    return null;
  }
}

export function forgetToken(): void {
  try {
    sessionStorage.removeItem(RESTING_KEY);
  } catch {
    // Nothing was kept.
  }
}
