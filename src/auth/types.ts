import type { Role } from "./roles";

/** "moved": another tab signed in to another organization, and the renewed token is no longer for this tab's one. */
export type AuthStatus = "loading" | "unauthenticated" | "authenticated" | "moved" | "error";

/** The signed-in user as the tokens describe them: enough for the menu and the header. Each service checks the token itself. */
export interface AuthUser {
  /** The Keycloak user id (sub); GET /v1/me calls it userId. */
  id: string;
  username: string;
  /** Shown in the header. */
  name: string;
  email: string | null;
  /** Empty for a new user until the first invite code is accepted. */
  roles: Role[];
  /** The alias of the user's organization, which is the tenant id; null before joining. */
  tenantId: string | null;
}
