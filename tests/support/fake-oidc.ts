import type { User } from "oidc-client-ts";
import { vi } from "vitest";
import type { OidcClient } from "../../src/auth/oidc";
import { makeJwt } from "./jwt";

export interface OidcUserOptions {
  sub?: string;
  name?: string;
  /** platform-admin becomes a realm role; trader and tenant-admin become the group in each organization. */
  roles?: string[];
  /** An alias, a list of aliases or an object keyed by alias (an entry may set its own groups), as contract v2's claim. */
  organization?: unknown;
  /** Replaces the groups every organization gets from the roles. */
  groups?: string[];
  /** Added to realm_access.roles as they are. */
  realmRoles?: string[];
  /** null leaves the e-mail out. */
  email?: string | null;
  expired?: boolean;
  /** The login state the library hands back after the callback. */
  state?: unknown;
}

const GROUP_ROLES = new Set(["trader", "tenant-admin"]);

function organizationClaim(organization: unknown, groups: string[]): unknown {
  const entry = (alias: string, own: unknown = {}) => ({ id: alias, groups, ...(typeof own === "object" && own !== null ? own : {}) });
  if (typeof organization === "string") return { [organization]: entry(organization) };
  if (Array.isArray(organization)) return Object.fromEntries(organization.map((alias) => [String(alias), entry(String(alias))]));
  if (typeof organization === "object" && organization !== null) {
    return Object.fromEntries(Object.entries(organization).map(([alias, own]) => [alias, entry(alias, own)]));
  }
  return organization;
}

/** What the OIDC library hands over after a login: tokens, profile and state. */
export function oidcUser(options: OidcUserOptions = {}): User {
  const { sub = "user-1", roles = [], realmRoles = [], expired = false } = options;
  const groups = options.groups ?? roles.filter((role) => GROUP_ROLES.has(role)).map((role) => `/${role}`);
  const accessToken = makeJwt({
    sub,
    preferred_username: "ana",
    realm_access: { roles: ["default-roles-chance", "offline_access", ...roles.filter((role) => !GROUP_ROLES.has(role)), ...realmRoles] },
    ...(options.organization === undefined ? {} : { organization: organizationClaim(options.organization, groups) }),
  });
  const profile = {
    sub,
    preferred_username: "ana",
    name: options.name ?? "Ana Novak",
    ...(options.email === null ? {} : { email: options.email ?? "ana@example.test" }),
  };
  return { access_token: accessToken, token_type: "Bearer", profile, expired, state: options.state } as unknown as User;
}

/** One event of the library; add returns the unsubscribe function, as UserManager's do. */
class FakeEvent<Args extends unknown[] = []> {
  readonly handlers = new Set<(...args: Args) => void>();
  add = (handler: (...args: Args) => void) => {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  };
  fire = (...args: Args) => this.handlers.forEach((handler) => handler(...args));
}

/** A stand-in for UserManager: every call is a spy, and the events are fired by hand. */
export function createFakeOidc(initial: User | null = null) {
  const loaded = new FakeEvent<[User]>();
  const unloaded = new FakeEvent();
  const expired = new FakeEvent();
  const expiring = new FakeEvent();

  const fake = {
    /** What getUser answers; storeUser and removeUser change it, a test may set it. */
    user: initial,
    getUser: vi.fn((): Promise<User | null> => Promise.resolve(fake.user)),
    storeUser: vi.fn((user: User | null): Promise<void> => {
      fake.user = user;
      return Promise.resolve();
    }),
    signinRedirect: vi.fn((_args?: unknown): Promise<void> => Promise.resolve()),
    signinCallback: vi.fn((_url?: string): Promise<User | undefined> => Promise.resolve(fake.user ?? undefined)),
    signinSilent: vi.fn((): Promise<User | null> => Promise.resolve(fake.user)),
    signoutRedirect: vi.fn((): Promise<void> => Promise.resolve()),
    removeUser: vi.fn((): Promise<void> => {
      fake.user = null;
      return Promise.resolve();
    }),
    events: {
      addUserLoaded: loaded.add,
      addUserUnloaded: unloaded.add,
      addAccessTokenExpired: expired.add,
      addAccessTokenExpiring: expiring.add,
    },
    emit: { loaded: loaded.fire, unloaded: unloaded.fire, expired: expired.fire, expiring: expiring.fire },
    /** How many handlers each event has, to prove the provider unsubscribes. */
    subscribed: () => ({ loaded: loaded.handlers.size, unloaded: unloaded.handlers.size, expired: expired.handlers.size, expiring: expiring.handlers.size }),
  };
  // Typed as the real interface, so the fake cannot drift from what the app calls.
  const client: OidcClient = fake;
  return Object.assign(fake, { client });
}

export type FakeOidc = ReturnType<typeof createFakeOidc>;

/** The next renewals bring this user, which is stored and announced before the call ends, as the library does. */
export function renewTo(oidc: FakeOidc, user: User): void {
  oidc.signinSilent.mockImplementation(async () => {
    await oidc.getUser();
    oidc.user = user;
    oidc.emit.loaded(user);
    return user;
  });
}
