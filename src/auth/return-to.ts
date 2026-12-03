import { CALLBACK_PATH } from "./oidc";

/**
 * Where the browser goes after the login. The value travels through the login state, so only a path of this app
 * counts; anything else, and the callback address itself, becomes "/".
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/";
  const local = value.startsWith("/") && !value.startsWith("//") && !value.includes("\\");
  const callback = value === CALLBACK_PATH || value.startsWith(`${CALLBACK_PATH}?`);
  return local && !callback ? value : "/";
}
