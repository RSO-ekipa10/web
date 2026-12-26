import type { AppConfig } from "../config/types";
import { SHARE_READY_PATH } from "../share/link";

/**
 * Where a switch of organization comes back to. A page about one market or one deposit has nothing to show in the
 * other organization ("Market not found"), so the list it belongs to opens instead; any other page comes back as it was.
 * The page of a share link does too: what the link offers depends on the organization of the session.
 */
export function pathAfterSwitch(pathname: string, search: string, config: Pick<AppConfig, "depositSuccessPath" | "depositCancelPath">): string {
  if (/^\/markets\/[^/]+/.test(pathname) || pathname === SHARE_READY_PATH) return "/markets";
  if (pathname === config.depositSuccessPath || pathname === config.depositCancelPath) return "/wallet";
  return `${pathname}${search}`;
}
