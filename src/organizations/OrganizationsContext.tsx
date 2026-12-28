import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { useApi } from "../api/ApiContext";
import { listMyOrganizations } from "../api/tenants";
import type { MyOrganization } from "../api/tenants";
import { useAuth } from "../auth/AuthContext";
import { forgetPickerAsked, pickerAskedFor, rememberPickerAsked } from "../auth/organization-picker";
import { nameTabOrganization } from "../auth/tab-organization";
import { SHARE_PATH } from "../share/link";
import { joinedOf } from "./joined";

export interface OrganizationsValue {
  /** Every membership of the user, oldest first (GET /v1/me/organizations, all pages). */
  organizations: MyOrganization[];
  /** The identity provider may lack one of the memberships yet: signing in to that one would fail until it is false. */
  identityPending: boolean;
  loading: boolean;
  /** Why the list could not be read; every page works without it. */
  error: unknown;
  /** Reads the list again, once the identity provider has caught up or after a failure. */
  reload: () => void;
  /** reload() for a page about to open the profile with a new membership, which signs in for it by itself. */
  handOver: () => void;
}

interface Snapshot {
  organizations: MyOrganization[];
  identityPending: boolean;
  loading: boolean;
  error: unknown;
}

const NONE: OrganizationsValue = { organizations: [], identityPending: false, loading: false, error: null, reload: () => undefined, handOver: () => undefined };

const OrganizationsContext = createContext<OrganizationsValue>(NONE);

/** The user's memberships; a page rendered outside the provider sees none. */
export const useOrganizations = (): OrganizationsValue => use(OrganizationsContext);

/** The membership the session is in: the token names the organization by its alias. */
export function currentOrganization(organizations: readonly MyOrganization[], tenantId: string | null | undefined): MyOrganization | null {
  if (!tenantId) return null;
  return organizations.find((organization) => organization.alias === tenantId || organization.tenantId === tenantId) ?? null;
}

/**
 * The session's organization is suspended: its services refuse every change but a withdrawal, so the pages disable the
 * rest. False while the list is unread or cannot be read; the services refuse anyway (403 tenant_suspended).
 */
export function useCurrentSuspended(): boolean {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  return currentOrganization(organizations, user?.tenantId)?.status === "suspended";
}

// A page holds 100; ten pages are far more organizations than a person joins, and a runaway cursor stops here.
const MAX_PAGES = 10;

/** While identityPending the list is read again after this pause, until the waits add up to the limit (as the profile). */
export const ORGANIZATIONS_PENDING_WAIT_MS = 5000;
export const ORGANIZATIONS_PENDING_LIMIT_MS = 120_000;

/**
 * Right after reload() the first waits are shorter: the identity provider takes a new membership within a second or
 * two, and the profile moves the session into it as soon as the list says so. They count towards the limit by their
 * length, so the list gives up after the same 2 minutes.
 */
export const ORGANIZATIONS_SOON_WAIT_MS = 1000;
export const ORGANIZATIONS_SOON_WAITS = 5;

/** Reads every page once for the signed-in frame, again on reload(), and again while the identity provider catches up. */
export function OrganizationsProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const [snapshot, setSnapshot] = useState<Snapshot>({ organizations: [], identityPending: false, loading: true, error: null });
  const [round, setRound] = useState({ count: 0, waits: 0, waited: 0, reloaded: false });

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function readAll(): Promise<Snapshot> {
      const organizations: MyOrganization[] = [];
      let identityPending = false;
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result = await listMyOrganizations(api, cursor, controller.signal);
        organizations.push(...result.items);
        identityPending = identityPending || result.identityPending;
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      return { organizations, identityPending, loading: false, error: null };
    }
    readAll().then(
      (next) => {
        if (controller.signal.aborted) return;
        setSnapshot(next);
        if (next.identityPending && round.waited < ORGANIZATIONS_PENDING_LIMIT_MS) {
          const pause = round.reloaded && round.waits < ORGANIZATIONS_SOON_WAITS ? ORGANIZATIONS_SOON_WAIT_MS : ORGANIZATIONS_PENDING_WAIT_MS;
          timer = setTimeout(() => setRound(({ count, waits, waited, reloaded }) => ({ count: count + 1, waits: waits + 1, waited: waited + pause, reloaded })), pause);
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setSnapshot((previous) => ({ ...previous, loading: false, error }));
      },
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, round]);

  // A member of several organizations comes back from the password with a token that names none: ask once more, and the
  // identity provider's session answers with its picker (see organization-picker.ts).
  const { user, login } = useAuth();
  const location = useLocation();
  const { pathname, search, key } = location;
  // A page that a join or a new organization handed over moves the session into it by itself; a picker started next to
  // it would race that sign-in, and the browser follows only the last one.
  const handedOver = joinedOf(location.state as unknown)?.tenantId !== undefined;
  // The router brings the profile in a transition, so the list can be here first: the page left counts from handOver() on.
  const leaving = useRef<string | null>(null);
  useEffect(() => {
    if (leaving.current !== key) leaving.current = null;
    if (!user || snapshot.loading || snapshot.error) return;
    if (user.tenantId) {
      forgetPickerAsked();
      const current = currentOrganization(snapshot.organizations, user.tenantId);
      if (current) nameTabOrganization(current);
      return;
    }
    // A share link names its organization, so the picker has nothing to ask on its page; the next page may.
    if (pathname === SHARE_PATH) return;
    if (leaving.current !== null || handedOver || snapshot.identityPending || snapshot.organizations.length < 2 || pickerAskedFor(user.id)) return;
    rememberPickerAsked(user.id);
    void login(`${pathname}${search}`);
  }, [user, snapshot, login, pathname, search, key, handedOver]);

  const reload = useCallback(() => setRound(({ count }) => ({ count: count + 1, waits: 0, waited: 0, reloaded: true })), []);
  const handOver = useCallback(() => {
    leaving.current = key;
    reload();
  }, [key, reload]);
  const value = useMemo<OrganizationsValue>(() => ({ ...snapshot, reload, handOver }), [snapshot, reload, handOver]);
  return <OrganizationsContext value={value}>{children}</OrganizationsContext>;
}
