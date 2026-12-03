import type { Role } from "./roles";
import type { AuthUser } from "./types";

/** Who may open a route; every condition given must hold. This only shapes the UI: the API decides. */
export interface RouteAccess {
  /** One of these roles is needed. Left out, any signed-in user qualifies. */
  roles?: readonly Role[];
  /** None of these roles may be present. */
  notRoles?: readonly Role[];
  /** "required": the user is in a tenant. "none": not yet. */
  tenant?: "required" | "none";
}

export type Denial = "role" | "tenant-required" | "tenant-present";

export type AccessDecision = { allowed: true } | { allowed: false; reason: Denial };

export const hasAnyRole = (user: AuthUser, roles: readonly Role[]): boolean => roles.some((role) => user.roles.includes(role));

function denial(user: AuthUser, { roles, notRoles, tenant }: RouteAccess): Denial | null {
  const inTenant = user.tenantId !== null;
  if (tenant === "required" && !inTenant) return "tenant-required";
  if (tenant === "none" && inTenant) return "tenant-present";
  if (roles && !hasAnyRole(user, roles)) return "role";
  if (notRoles && hasAnyRole(user, notRoles)) return "role";
  return null;
}

export function evaluateAccess(user: AuthUser, access: RouteAccess): AccessDecision {
  const reason = denial(user, access);
  return reason === null ? { allowed: true } : { allowed: false, reason };
}

/** Where "/" leads: the tenants for a platform admin, the join page before joining, the markets otherwise. */
export function landingPath(user: AuthUser): string {
  if (hasAnyRole(user, ["platform-admin"])) return "/platform/tenants";
  return user.tenantId === null ? "/join" : "/markets";
}
