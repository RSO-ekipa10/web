import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ErrorResponse } from "oidc-client-ts";
import type { User } from "oidc-client-ts";
import { useLocation, useNavigate } from "react-router";
import { ApiError } from "../api/errors";
import { reloadPage } from "../lib/navigation";
import { CALLBACK_PATH, isEndedSigninStep, isMissingSigninState, scopeFor, SIGN_UP_PROMPT, SILENT_PROMPT } from "./oidc";
import { forgetPickerAsked } from "./organization-picker";
import { refusedSwitchIn, refusedSwitchState, switchTargetOf, UNNAMED_ORGANIZATION } from "./organization-switch";
import type { SwitchTarget } from "./organization-switch";
import type { OidcClient } from "./oidc";
import { LONG_PAUSES_MS, SHORT_PAUSES_MS, isRefusal, renewPatiently } from "./renewal";
import { safeReturnTo } from "./return-to";
import { rememberTabOrganization, tabOrganization } from "./tab-organization";
import { organizationsIn, userFromTokens } from "./token";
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
  /** Without any page of the identity provider: where it would ask for something, the callback says so instead. */
  silent?: boolean;
}

export interface AuthContextValue {
  status: AuthStatus;
  /** Set only while status is "authenticated". */
  user: AuthUser | null;
  /** The organization this tab was in; set only while status is "moved". */
  movedFrom: SwitchTarget | null;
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
  /**
   * An access token for the API, renewed first when it has run out; null without a session. While status is "moved" it
   * throws the 401 the services would answer with: no request of this tab may go out for the other organization.
   */
  getAccessToken: () => Promise<string | null>;
  /** Renews the tokens so changed roles or a new tenant reach them. True when that worked. */
  refreshSession: () => Promise<boolean>;
  /** For an API that refuses the token for good: drops the session and shows the sign-in page. */
  expireSession: () => Promise<void>;
}

type Session = Pick<AuthContextValue, "status" | "user" | "movedFrom" | "error" | "notice">;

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
/** Set while this tab may not sign in by itself: it has, or it was left behind. A renewal that works and a sign-in of the user allow it again. */
const BY_ITSELF_KEY = "chance.signed-in-by-itself";

/** True only the first time in a tab, and never without storage: a sign-in that keeps failing must not loop. */
function firstInTab(key: string): boolean {
  try {
    if (sessionStorage.getItem(key) !== null) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}

function allowSigningInByItself(): void {
  try {
    sessionStorage.removeItem(BY_ITSELF_KEY);
  } catch {
    // Nothing was kept, and without storage it never happens.
  }
}

const isSilent = (signinState: unknown): boolean => (signinState as { silent?: unknown } | null | undefined)?.silent === true;

const NOTHING = { user: null, movedFrom: null, error: null, notice: null };
const LOADING: Session = { ...NOTHING, status: "loading" };

const signedOut = (notice: string | null = null): Session => ({ ...NOTHING, status: "unauthenticated", notice });

const broken = (cause: unknown): Session => ({ ...NOTHING, status: "error", error: cause instanceof Error ? cause : new Error(String(cause)) });

function sessionOf(oidcUser: User | null | undefined): Session {
  if (!oidcUser || oidcUser.expired) return signedOut();
  try {
    return { ...NOTHING, status: "authenticated", user: userFromTokens(oidcUser.access_token, oidcUser.profile) };
  } catch (error) {
    return broken(error);
  }
}

/** The session of a sign-in or of a token that is still this tab's: from here on the tab is in the organization it names. */
function sessionInto(oidcUser: User | null | undefined): Session {
  const session = sessionOf(oidcUser);
  if (session.user) {
    const { tenantId } = session.user;
    const name = [switchTargetOf(oidcUser?.state), tabOrganization()].find((known) => known?.alias === tenantId)?.name ?? null;
    rememberTabOrganization(tenantId === null ? null : { alias: tenantId, name });
  }
  return session;
}

/** The organization this tab was in, when the token names another one, alone or as well. */
function leftBehind(accessToken: string): SwitchTarget | null {
  const own = tabOrganization();
  if (own === null || organizationsIn(accessToken).every((alias) => alias === own.alias)) return null;
  return { alias: own.alias, name: own.name ?? UNNAMED_ORGANIZATION };
}

/** The session of a token that was stored or renewed. */
function sessionAfter(oidcUser: User | null | undefined): Session {
  if (!oidcUser || oidcUser.expired) return sessionOf(oidcUser);
  try {
    const movedFrom = leftBehind(oidcUser.access_token);
    return movedFrom === null ? sessionInto(oidcUser) : { ...NOTHING, status: "moved", movedFrom };
  } catch (error) {
    return broken(error);
  }
}

/** Whether what the page shows is still of this tab's user and organization. */
const isCurrent = (shown: AuthUser | null, stored: User | null): boolean =>
  shown === null ? stored === null : stored?.profile.sub === shown.id && shown.tenantId === (tabOrganization()?.alias ?? null);

const lacksRole = ({ user }: Session): boolean => user !== null && user.tenantId !== null && user.roles.every((role) => role === "platform-admin");

/** What a request gets in place of a token meanwhile: the 401 it would come back with, so a kept Idempotency-Key stays. */
const movedOn = () =>
  new ApiError({ status: 401, type: "about:blank", code: "unauthorized", title: "Another tab has moved on", detail: "Go back to the organization of this tab first." });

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
  const here = useRef("/");
  useEffect(() => {
    here.current = pathname + search;
  }, [pathname, search]);
  const [session, setSession] = useState<Session>(LOADING);
  const started = useRef<Promise<void>>(undefined);
  const starting = useRef(true);
  const inFlight = useRef<Promise<User | null>>(undefined);
  /** The last renewal was refused: its refresh token is spent. */
  const refused = useRef(false);
  /** A sign-in of its own or a sign-out is under way, and the browser about to leave. */
  const leaving = useRef(false);
  const shown = useRef<AuthUser | null>(null);
  useEffect(() => {
    shown.current = session.user;
  }, [session.user]);

  // Back brings an earlier page out of the back-forward cache as it was left, also when this tab has switched the
  // organization, signed out or signed somebody else in since.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      void manager
        .getUser()
        .catch(() => null)
        .then((stored) => {
          if (isCurrent(shown.current, stored)) return;
          setSession(LOADING);
          reloadPage();
        });
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [manager]);

  // The realm rotates refresh tokens and takes a used one once more at most, for a lost answer, so all callers share the
  // renewal in flight, its later tries included.
  const renew = useCallback(
    (pausesMs: readonly number[] = SHORT_PAUSES_MS): Promise<User | null> => {
      const wanted = async () => (await manager.getUser()) !== null;
      inFlight.current ??= renewPatiently(() => manager.signinSilent(), pausesMs, wanted)
        .then(
          (user) => {
            refused.current = false;
            return user;
          },
          (error: unknown) => {
            refused.current = isRefusal(error);
            throw error;
          },
        )
        .finally(() => {
          inFlight.current = undefined;
        });
      return inFlight.current;
    },
    [manager],
  );

  // The refresh token keeps the scope it was granted, so a switch survives the silent renewals.
  const login = useCallback(
    async (returnTo = "/", { organization = null, create = false, replace = false, silent = false }: LoginOptions = {}) => {
      // Only what the answer needs: the login state is kept as JSON until the callback.
      const switchTo = organization ? { alias: organization.alias, name: organization.name } : null;
      const state = { returnTo: safeReturnTo(returnTo), ...(switchTo ? { switchTo } : {}), ...(silent ? { silent } : {}) };
      rememberReturnTo(state.returnTo);
      await manager.signinRedirect({
        state,
        ...(switchTo ? { scope: scopeFor(switchTo.alias) } : {}),
        ...(create ? { prompt: SIGN_UP_PROMPT } : silent ? { prompt: SILENT_PROMPT } : {}),
        ...(replace ? { redirectMethod: "replace" as const } : {}),
      });
    },
    [manager],
  );

  /** One sign-in nobody asked for, back to this page and organization. False when this tab has had it, or is without storage. */
  const signInByItself = useCallback(
    (otherwise: () => void): boolean => {
      if (!firstInTab(BY_ITSELF_KEY)) return false;
      leaving.current = true;
      setSession(LOADING);
      const own = tabOrganization();
      const organization = own && { alias: own.alias, name: own.name ?? UNNAMED_ORGANIZATION };
      login(here.current, { organization, replace: true, silent: true }).catch(() => {
        leaving.current = false;
        otherwise();
      });
      return true;
    },
    [login],
  );

  /**
   * The tokens are of no use any more. After a refusal the identity provider's own session often still lives: a refresh
   * token used twice, by a duplicated tab for instance, ends only what the app got from it. So the app asks once before
   * it shows the sign-in page.
   */
  const endSession = useCallback(async (): Promise<void> => {
    if (leaving.current) return;
    const drop = async () => {
      await manager.removeUser();
      setSession(signedOut(SESSION_ENDED));
    };
    if (!refused.current) setSession(signedOut(SESSION_ENDED));
    else if (!signInByItself(() => void drop())) await drop();
  }, [manager, signInByItself]);

  /** Shows the session of a renewed token. One without the role gets it back from a sign-in by name (see the callback). */
  const goOn = useCallback(
    (user: User | null) => {
      if (leaving.current) return;
      const session = sessionAfter(user);
      if (lacksRole(session)) {
        if (signInByItself(() => setSession(session))) return;
      } else if (session.user) allowSigningInByItself();
      // Going back to its organization unasked would leave the other tab behind in turn.
      else if (session.movedFrom) firstInTab(BY_ITSELF_KEY);
      setSession(session);
    },
    [signInByItself],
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
          const failed = error instanceof ErrorResponse ? (error.state as { returnTo?: unknown } | undefined) : undefined;
          if (isSilent(failed)) {
            // The identity provider would have asked for something, so the session at hand is all there is.
            const works = stored?.expired === false;
            if (!works) await manager.removeUser();
            setSession(works ? sessionAfter(stored) : signedOut(SESSION_ENDED));
            void navigate(safeReturnTo(failed?.returnTo), { replace: true });
            return;
          }
          // The sign-up mail link usually opens a new tab, which lacks the login state of the tab that asked. The
          // identity provider's session exists by then, so a plain sign-in returns at once with a code for this tab.
          // The page the first tab asked for is in that lost state: this one lands on the start page.
          if (stored === null && isMissingSigninState(error) && new URLSearchParams(opened.search).has("code") && firstInTab(SIGNED_IN_AGAIN_KEY)) {
            await login();
            return;
          }
          const refusedSwitch = refusedSwitchIn(error);
          // Back from the app returns to the identity provider, which sends its old callback again with a spent state,
          // or answers a step sent again after the sign-in finished; a refused switch leaves the session where it was.
          // With a session that is still valid nothing else is wrong; any other failure is.
          if (!stored || stored.expired || !(refusedSwitch || isMissingSigninState(error) || isEndedSigninStep(error))) throw error;
          setSession(sessionAfter(stored));
          void navigate(safeReturnTo(recallReturnTo()), refusedSwitch ? { replace: true, state: refusedSwitchState(refusedSwitch) } : { replace: true });
          return;
        }
        const state = user?.state as { returnTo?: unknown } | undefined;
        const returnTo = safeReturnTo(state?.returnTo);
        const target = switchTargetOf(state);
        const silent = isSilent(state);
        // The browser has somebody else's session by now. This tab was still at its own user's work, and nobody asked here
        // to go on as another.
        if (silent && stored && user && stored.profile.sub !== user.profile.sub) {
          await manager.removeUser();
          rememberTabOrganization(null);
          setSession(signedOut(SESSION_ENDED));
          void navigate(returnTo, { replace: true });
          return;
        }
        if (!silent) allowSigningInByItself();
        const next = sessionOf(user);
        // A switch whose token names another organization, or none, was refused; someone else signing in was not.
        if (user && target && next.user && next.user.tenantId !== target.alias && (!stored || stored.profile.sub === user.profile.sub)) {
          const kept = stored && leftBehind(stored.access_token) === null ? await keep(stored, user) : user;
          setSession(kept === user ? sessionInto(user) : sessionAfter(kept));
          void navigate(returnTo, { replace: true, state: refusedSwitchState(target) });
          return;
        }
        // A token of the plain scope names its organization without a role once the user joins a second one; asked for by
        // name it stays whole. If that sign-in cannot start, the session at hand still works.
        if (!target && next.user?.tenantId) {
          const organization = { alias: next.user.tenantId, name: UNNAMED_ORGANIZATION };
          // The note of the session before, maybe another user's: a second sign-in that is cut off must not be held against it.
          if (tabOrganization()?.alias !== organization.alias) rememberTabOrganization(null);
          if (await login(returnTo, { organization, replace: true, silent }).then(() => true, () => false)) return;
        }
        setSession(sessionInto(user));
        void navigate(returnTo, { replace: true });
        return;
      }
      const stored = await manager.getUser();
      if (!stored?.expired) {
        setSession(sessionAfter(stored));
        return;
      }
      try {
        goOn(await renew());
      } catch (error) {
        // The refresh token may still be good, so an outage leaves it for the next load.
        if (!isRefusal(error)) throw new Error(UNREACHABLE, { cause: error });
        await endSession();
      }
    })().then(
      () => {
        starting.current = false;
      },
      // A start that fails says so until the page is loaded again.
      (error: unknown) => setSession(broken(error)),
    );
  }, [manager, navigate, renew, login, goOn, endSession]);

  useEffect(() => {
    const unsubscribe = [
      // A renewal, or the callback, which goes on from here by itself.
      manager.events.addUserLoaded((user) => (inFlight.current === undefined ? setSession(sessionOf(user)) : goOn(user))),
      manager.events.addUserUnloaded(() => setSession(signedOut())),
      // A renewal that is still trying has the last word; its new user arrives through "loaded".
      manager.events.addAccessTokenExpired(() => {
        // Of the session from before, a second after it was read: what becomes of it is the start's to say.
        if (starting.current) return;
        if (inFlight.current === undefined) void endSession();
        else void inFlight.current.catch(() => null).then((user) => (user === null ? endSession() : undefined));
      }),
      // A failed early renewal changes nothing: the "expired" event ends the session when the time is up.
      manager.events.addAccessTokenExpiring(() => void renew(LONG_PAUSES_MS).catch(() => null)),
    ];
    return () => unsubscribe.forEach((stop) => stop());
  }, [manager, renew, goOn, endSession]);

  const logout = useCallback(async () => {
    leaving.current = true;
    forgetPickerAsked();
    const forget = async () => {
      rememberTabOrganization(null);
      await manager.removeUser();
    };
    rememberTabOrganization(null);
    // The library stores the tokens of a renewal under way whenever they come, also after the sign-out.
    void inFlight.current?.then(forget, () => undefined);
    try {
      await manager.signoutRedirect();
    } catch {
      // The end-session request did not start; this tab signs out anyway.
      await forget();
      setSession(signedOut());
    }
  }, [manager]);

  const getAccessToken = useCallback(async () => {
    const stored = await manager.getUser();
    const user = stored?.expired ? await renew().catch(() => null) : stored;
    if (user && leftBehind(user.access_token) !== null) throw movedOn();
    // Of a page that Back brought up in another organization, before it is loaded again.
    if (user && shown.current?.tenantId && !isCurrent(shown.current, user)) throw movedOn();
    return user?.access_token ?? null;
  }, [manager, renew]);

  const refreshSession = useCallback(async () => {
    const user = await renew().catch(() => null);
    if (user) goOn(user);
    return user !== null;
  }, [renew, goOn]);

  const expireSession = useCallback(async () => {
    if (refused.current) return endSession();
    await manager.removeUser();
    setSession(signedOut(SESSION_ENDED));
  }, [manager, endSession]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...session, login, logout, getAccessToken, refreshSession, expireSession }),
    [session, login, logout, getAccessToken, refreshSession, expireSession],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}
