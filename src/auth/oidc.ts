import { ErrorResponse, UserManager, WebStorageStateStore } from "oidc-client-ts";
import type { AppConfig } from "../config/types";

/** The return address of the login; the realm allows "<web url>/*". */
export const CALLBACK_PATH = "/auth/callback";

export const BASE_SCOPE = "openid profile email";

/**
 * The realm's client scope that adds the organization and its groups to the token. Plain, the first sign-in of a member
 * of several organizations names none (the realm asks for the password first) and a second one in the same session
 * shows Keycloak's picker; "chance-organization:<alias>" asks for that one, and a non-member's token names none
 * (organization-switch.ts). A session of the plain scope loses its role at the first renewal after the user joins another
 * organization, so AuthProvider follows it with a sign-in by name.
 */
export const ORGANIZATION_SCOPE = "chance-organization";

const ALIAS = /^[A-Za-z0-9._-]+$/;

/** The scope of a sign-in: for one organization, or without an alias for the one the user picks. */
export function scopeFor(alias?: string | null): string {
  if (!alias) return `${BASE_SCOPE} ${ORGANIZATION_SCOPE}`;
  if (!ALIAS.test(alias)) throw new Error("The organization alias is not valid");
  return `${BASE_SCOPE} ${ORGANIZATION_SCOPE}:${alias}`;
}

/**
 * The "prompt" of an authorization request that asks for the sign-up form (OpenID Connect, Initiating User
 * Registration). The realm must allow registration; after the form, the e-mail link and the password it returns to the
 * callback, in whichever tab the mail link opened.
 */
export const SIGN_UP_PROMPT = "create";

/** The "prompt" of a request that must not show a page: the session answers it, or the callback gets login_required. */
export const SILENT_PROMPT = "none";

// oidc-client-ts 3.5 has no error class for it, only this message; the oidc tests pin it against the library.
const MISSING_STATE = "No matching state found in storage";

/** The callback names a login state this tab does not have: another tab asked, or the state was spent already. */
export function isMissingSigninState(error: unknown): boolean {
  return error instanceof Error && error.message === MISSING_STATE;
}

/**
 * Keycloak's answer to a step of a sign-in that is over already: the organization picker sent a second time (a double
 * click, whose first answer the browser drops), or a login page reloaded after another tab finished the sign-in.
 * Nothing was refused.
 */
export function isEndedSigninStep(error: unknown): boolean {
  return error instanceof ErrorResponse && error.error === "temporarily_unavailable" && error.error_description === "authentication_expired";
}

type Watched = "UserLoaded" | "UserUnloaded" | "AccessTokenExpired" | "AccessTokenExpiring";

/** The part of UserManager the app calls, so the tests can hand in a fake. Each add... returns its own unsubscribe. */
export type OidcClient = Pick<UserManager, "getUser" | "storeUser" | "signinRedirect" | "signinCallback" | "signinSilent" | "signoutRedirect" | "removeUser"> & {
  events: Pick<UserManager["events"], `add${Watched}`>;
};

/**
 * Code flow with PKCE: for response type "code" the library makes a code verifier and sends its S256 challenge.
 * The tokens and the short-lived login state stay in sessionStorage (ADR-024). No user info call: the ID token has
 * the name, the access token the roles and the tenant.
 *
 * automaticSilentRenew is off on purpose. The realm rotates refresh tokens and takes a used one once more at most, so the library's
 * timer next to a renewal of our own could spend the same refresh token twice. AuthProvider renews on the "expiring"
 * event through the one renewal that every caller shares.
 *
 * The library waits for ever unless it is told a limit; a sign-in would then never end in an error the page can show.
 */
export function createUserManager(config: AppConfig, origin = window.location.origin): UserManager {
  const sessionStore = new WebStorageStateStore({ store: window.sessionStorage });
  return new UserManager({
    authority: config.issuer,
    client_id: config.clientId,
    response_type: "code",
    scope: scopeFor(),
    redirect_uri: new URL(CALLBACK_PATH, origin).href,
    post_logout_redirect_uri: new URL("/", origin).href,
    loadUserInfo: false,
    automaticSilentRenew: false,
    requestTimeoutInSeconds: 10,
    userStore: sessionStore,
    stateStore: sessionStore,
  });
}
