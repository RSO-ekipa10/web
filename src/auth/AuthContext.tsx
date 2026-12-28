import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { User } from "oidc-client-ts";
import { useLocation, useNavigate } from "react-router";
import { CALLBACK_PATH, isEndedSigninStep, isMissingSigninState, scopeFor, SIGN_UP_PROMPT } from "./oidc";
import { forgetPickerAsked } from "./organization-picker";
import { refusedSwitchIn, refusedSwitchState, switchTargetOf, UNNAMED_ORGANIZATION } from "./organization-switch";
import type { SwitchTarget } from "./organization-switch";
import type { OidcClient } from "./oidc";
import { LONG_PAUSES_MS, SHORT_PAUSES_MS, isRefusal, renewPatiently } from "./renewal";
import { safeReturnTo } from "./return-to";
import { userFromTokens } from "./token";
import type { AuthStatus, AuthUser } from "./types";

export interface LoginOptions {
  /**
   * The organization the token is to name: a switch. Its name goes along in the login state, for the line the page
   * shows when the identity provider refuses the switch.
   */
  organization?: SwitchTarget | null;
  /** Opens the identity provider's sign-up form instead of its login form; a new account has no organization yet. */
  create?: boolean;
  /** Takes this page's place in the history: for a sign-in nobody asked for, which Back must not come upon. */
  replace?: boolean;
}

export interface AuthContextValue {
  status: AuthStatus;
  /** Set only while status is "authenticated". */
  user: AuthUser | null;
  /** Why the login failed; set only while status is "error". */
  error: Error | null;
  /** A line for the sign-in page, such as why the session ended. */
  notice: string | null;
  /**
   * Off to the identity provider; back at returnTo afterwards (a path of this app, fragment included). With an
   * organization the token is for that one: a switch, which the identity provider's session answers without a form.
   * A refused switch comes back to returnTo in the session from before, and the page says so. Without an organization
   * a member of several picks one there. With create the identity provider shows its sign-up form, and the new user
   * comes back through the same callback as after a login.
   */
  login: (returnTo?: string, options?: LoginOptions) => Promise<void>;
  /** Ends the session at the identity provider, which sends the browser back to the start page. */
  logout: () => Promise<void>;
  /** An access token for the API, renewed first when it has run out; null without a session. */
  getAccessToken: () => Promise<string | null>;
  /** Renews the tokens so changed roles or a new tenant reach them. True when that worked. */
  refreshSession: () => Promise<boolean>;
  /** For an API that refuses the token for good: drops the session and shows the sign-in page. */
  expireSession: () => Promise<void>;
}

type Session = Pick<AuthContextValue, "status" | "user" | "error" | "notice">;

const SESSION_ENDED = "Your session has ended. Sign in again to continue.";
const UNREACHABLE = "The identity provider does not answer. Load the page again in a moment to go on where you were.";

/** The page the latest sign-in of this tab was headed for; the login state that also has it is gone after a callback. */
const RETURN_TO_KEY = "chance.return-to";

function rememberReturnTo(path: string): void {
  try {
    sessionStorage.setItem(RETURN_TO_KEY, path);
  } catch {
    // Storage turned off: a failed callback with a valid session goes to the start page instead.
  }
}

function recallReturnTo(): string | null {
  try {
    return sessionStorage.getItem(RETURN_TO_KEY);
  } catch {
    return null;
  }
}

/** Set once this tab answered a callback without its login state by signing in again. */
const SIGNED_IN_AGAIN_KEY = "chance.callback-signed-in-again";

/** True only the first time in a tab, and never without storage: a callback that keeps failing must not loop. */
function firstSignInAgain(): boolean {
  try {
    if (sessionStorage.getItem(SIGNED_IN_AGAIN_KEY) !== null) return false;
    sessionStorage.setItem(SIGNED_IN_AGAIN_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

const LOADING: Session = { status: "loading", user: null, error: null, notice: null };

const signedOut = (notice: string | null = null): Session => ({ status: "unauthenticated", user: null, error: null, notice });

const broken = (cause: unknown): Session => ({
  status: "error",
  user: null,
  error: cause instanceof Error ? cause : new Error(String(cause)),
  notice: null,
});

function sessionOf(oidcUser: User | null | undefined): Session {
  if (!oidcUser || oidcUser.expired) return signedOut();
  try {
    return { status: "authenticated", user: userFromTokens(oidcUser.access_token, oidcUser.profile), error: null, notice: null };
  } catch (error) {
    return broken(error);
  }
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = use(AuthContext);
  if (value === null) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

/**
 * The login state. At start it either finishes a login (the identity provider sent the browser to CALLBACK_PATH) or
 * picks up the session kept in sessionStorage, renewed first when it has run out. Needs a router above it.
 */
export function AuthProvider({ manager, children }: { manager: OidcClient; children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  // The address the app was opened at: later navigations must not start the login over.
  const openedAt = useRef({ pathname, search });
  const [session, setSession] = useState<Session>(LOADING);
  const started = useRef<Promise<void>>(undefined);
  const inFlight = useRef<Promise<User | null>>(undefined);

  // The realm rotates refresh tokens and refuses a reused one, so all callers share the renewal in flight, its later
  // tries included.
  const renew = useCallback(
    (pausesMs: readonly number[] = SHORT_PAUSES_MS): Promise<User | null> => {
      const wanted = async () => (await manager.getUser()) !== null;
      inFlight.current ??= renewPatiently(() => manager.signinSilent(), pausesMs, wanted).finally(() => {
        inFlight.current = undefined;
      });
      return inFlight.current;
    },
    [manager],
  );

  // The refresh token keeps the scope it was granted, so a switch survives the silent renewals.
  const login = useCallback(
    async (returnTo = "/", { organization = null, create = false, replace = false }: LoginOptions = {}) => {
      // Only what the answer needs: the login state is kept as JSON until the callback.
      const switchTo = organization ? { alias: organization.alias, name: organization.name } : null;
      const state = { returnTo: safeReturnTo(returnTo), ...(switchTo ? { switchTo } : {}) };
      rememberReturnTo(state.returnTo);
      await manager.signinRedirect({
        state,
        ...(switchTo ? { scope: scopeFor(switchTo.alias) } : {}),
        ...(create ? { prompt: SIGN_UP_PROMPT } : {}),
        ...(replace ? { redirectMethod: "replace" as const } : {}),
      });
    },
    [manager],
  );

  useEffect(() => {
    // After a refused switch the session from before goes on: its refresh token still names its organization. One that
    // ran out while the identity provider asked for the password is renewed; without that, the new session stays.
    async function keep(before: User, after: User): Promise<User> {
      await manager.storeUser(before);
      if (!before.expired) return before;
      const renewed = await renew().catch(() => null);
      if (renewed) return renewed;
      await manager.storeUser(after);
      return after;
    }

    // StrictMode runs effects twice, and the code of a login can be redeemed only once.
    started.current ??= (async () => {
      const opened = openedAt.current;
      if (opened.pathname === CALLBACK_PATH) {
        // null: no session in this tab; undefined: the store cannot be read. Read first: the callback stores its user.
        const stored = await manager.getUser().catch(() => undefined);
        let user: User | undefined;
        try {
          user = await manager.signinCallback(`${window.location.origin}${opened.pathname}${opened.search}`);
        } catch (error) {
          // The sign-up mail link usually opens a new tab, which lacks the login state of the tab that asked. The
          // identity provider's session exists by then, so a plain sign-in returns at once with a code for this tab.
          // The page the first tab asked for is in that lost state: this one lands on the start page.
          if (stored === null && isMissingSigninState(error) && new URLSearchParams(opened.search).has("code") && firstSignInAgain()) {
            await login();
            return;
          }
          const refused = refusedSwitchIn(error);
          // Back from the app returns to the identity provider, which sends its old callback again with a spent state,
          // or answers a step sent again after the sign-in finished; a refused switch leaves the session where it was.
          // With a session that is still valid nothing else is wrong; any other failure is.
          if (!stored || stored.expired || !(refused || isMissingSigninState(error) || isEndedSigninStep(error))) throw error;
          setSession(sessionOf(stored));
          void navigate(safeReturnTo(recallReturnTo()), refused ? { replace: true, state: refusedSwitchState(refused) } : { replace: true });
          return;
        }
        const state = user?.state as { returnTo?: unknown } | undefined;
        const returnTo = safeReturnTo(state?.returnTo);
        const target = switchTargetOf(state);
        const next = sessionOf(user);
        // A switch whose token names another organization, or none, was refused; someone else signing in was not.
        if (user && target && next.user && next.user.tenantId !== target.alias && (!stored || stored.profile.sub === user.profile.sub)) {
          setSession(sessionOf(stored ? await keep(stored, user) : user));
          void navigate(returnTo, { replace: true, state: refusedSwitchState(target) });
          return;
        }
        // A token of the plain scope names its organization without a role once the user joins a second one; asked for by
        // name it stays whole. If that sign-in cannot start, the session at hand still works.
        if (!target && next.user?.tenantId) {
          const organization = { alias: next.user.tenantId, name: UNNAMED_ORGANIZATION };
          if (await login(returnTo, { organization, replace: true }).then(() => true, () => false)) return;
        }
        setSession(next);
        void navigate(returnTo, { replace: true });
        return;
      }
      const stored = await manager.getUser();
      const user = stored?.expired
        ? await renew().catch(async (error: unknown) => {
            // The refresh token may still be good, so an outage leaves it for the next load.
            if (!isRefusal(error)) throw new Error(UNREACHABLE, { cause: error });
            await manager.removeUser();
            return null;
          })
        : stored;
      setSession(sessionOf(user));
    })().catch((error: unknown) => setSession(broken(error)));
  }, [manager, navigate, renew, login]);

  useEffect(() => {
    const unsubscribe = [
      manager.events.addUserLoaded((user) => setSession(sessionOf(user))),
      manager.events.addUserUnloaded(() => setSession(signedOut())),
      // A renewal that is still trying has the last word; its new user arrives through "loaded".
      manager.events.addAccessTokenExpired(() => {
        if (inFlight.current === undefined) setSession(signedOut(SESSION_ENDED));
        else void inFlight.current.catch(() => null).then((user) => (user === null ? setSession(signedOut(SESSION_ENDED)) : undefined));
      }),
      // A failed early renewal changes nothing: the "expired" event ends the session when the time is up.
      manager.events.addAccessTokenExpiring(() => void renew(LONG_PAUSES_MS).catch(() => null)),
    ];
    return () => unsubscribe.forEach((stop) => stop());
  }, [manager, renew]);

  const logout = useCallback(async () => {
    forgetPickerAsked();
    try {
      await manager.signoutRedirect();
    } catch {
      // The end-session request did not start; this tab signs out anyway.
      await manager.removeUser();
      setSession(signedOut());
    }
  }, [manager]);

  const getAccessToken = useCallback(async () => {
    const stored = await manager.getUser();
    const user = stored?.expired ? await renew().catch(() => null) : stored;
    return user?.access_token ?? null;
  }, [manager, renew]);

  const refreshSession = useCallback(async () => {
    const user = await renew().catch(() => null);
    if (user) setSession(sessionOf(user));
    return user !== null;
  }, [renew]);

  const expireSession = useCallback(async () => {
    await manager.removeUser();
    setSession(signedOut(SESSION_ENDED));
  }, [manager]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...session, login, logout, getAccessToken, refreshSession, expireSession }),
    [session, login, logout, getAccessToken, refreshSession, expireSession],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}
