import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { CALLBACK_PATH } from "../auth/oidc";
import { CONTENT_ANCHOR, forgetToken, restingToken, restToken, SHARE_PATH, tokenIn } from "./link";

const ShareLinkContext = createContext<string | null>(null);

/** The token of the share link this tab opened; null without one, or when the address held only a part of it. */
export const useShareToken = (): string | null => use(ShareLinkContext);

/**
 * Takes the token of a share link out of the address as soon as it is read, so neither the address bar nor the history
 * keeps it. From then on it is in memory, above the frames with and without a session: a session that ends must not
 * lose it.
 *
 * It also rests in the tab's sessionStorage, but only while the link's page or the callback of a sign-in is open. That
 * is what brings it through a sign-in, whichever button or switch started it, and through a reload. Any other page
 * clears it. The sign-in itself never gets the token: the page it returns to is plain /share.
 */
export function ShareLinkProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { pathname, search, hash } = location;
  const state = location.state as unknown;
  const navigate = useNavigate();
  const onSharePage = pathname === SHARE_PATH;
  const keeps = onSharePage || pathname === CALLBACK_PATH;
  const fragment = onSharePage && hash !== "" && hash !== CONTENT_ANCHOR ? hash : null;
  const [link, setLink] = useState(() => ({ fragment, token: fragment !== null ? tokenIn(fragment) : keeps ? restingToken() : null }));
  // Another link pasted over the open page changes only the fragment, which loads nothing.
  if (fragment !== null && fragment !== link.fragment) setLink({ fragment, token: tokenIn(fragment) });
  const { token } = link;

  useEffect(() => {
    if (keeps && token !== null) restToken(token);
    else forgetToken();
  }, [keeps, token]);

  useEffect(() => {
    if (fragment !== null) void navigate({ pathname, search }, { replace: true, state });
  }, [fragment, navigate, pathname, search, state]);

  return <ShareLinkContext value={token}>{children}</ShareLinkContext>;
}
