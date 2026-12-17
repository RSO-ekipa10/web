import type { AppConfig } from "../config/types";

/**
 * Where a switch of organization comes back to. A page about one market or one deposit has nothing to show in the
 * other organization ("Market not found"), so the list it belongs to opens instead; any other page comes back as it was.
 */
export function pathAfterSwitch(pathname: string, search: string, config: Pick<AppConfig, "depositSuccessPath" | "depositCancelPath">): string {
  if (/^\/markets\/[^/]+/.test(pathname)) return "/markets";
  if (pathname === config.depositSuccessPath || pathname === config.depositCancelPath) return "/wallet";
  return `${pathname}${search}`;
}
