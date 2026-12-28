import { APP_ROLES } from "./roles";
import type { Role } from "./roles";
import type { AuthUser } from "./types";

type Claims = Record<string, unknown>;

/** The token is unreadable or does not describe one user in at most one tenant. */
export class TokenError extends Error {
  override name = "TokenError";
}

const isObject = (value: unknown): value is Claims => typeof value === "object" && value !== null && !Array.isArray(value);

function base64UrlToText(segment: string): string {
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/**
 * The claims of a JWT, unverified. The browser uses them only for what it shows; every service verifies the
 * signature against the realm's keys.
 */
export function decodeJwtPayload(token: string): Claims {
  const [, payload, ...rest] = token.split(".");
  if (!payload || rest.length !== 1) throw new TokenError("The access token is not a JWT");
  let claims: unknown;
  try {
    claims = JSON.parse(base64UrlToText(payload));
  } catch {
    claims = undefined;
  }
  if (!isObject(claims)) throw new TokenError("The access token cannot be read");
  return claims;
}

// Token contract v2 (ADR-059): the tenant role is a group of the organization, not a realm role.
const ROLE_OF_GROUP = new Map<unknown, Role>([
  ["/trader", "trader"],
  ["/tenant-admin", "tenant-admin"],
]);

/** The entry of the token's only organization; undefined when the claim names none or several, or is malformed. */
function onlyOrganization(claims: Claims): Claims | undefined {
  const organizations = claims["organization"];
  if (!isObject(organizations)) return undefined;
  const entries = Object.entries(organizations).flatMap(([alias, entry]) => (alias === "" ? [] : [entry]));
  const [only] = entries;
  return entries.length === 1 && isObject(only) ? only : undefined;
}

/**
 * The app roles, in the order of APP_ROLES. platform-admin is a realm role; the tenant role is the one group the user
 * has in the token's only organization. Both groups at once give no tenant role, and a realm role named trader or
 * tenant-admin counts for nothing.
 */
export function rolesFromClaims(claims: Claims): Role[] {
  const found = new Set<Role>();

  const realmAccess = claims["realm_access"];
  const realmRoles = isObject(realmAccess) ? realmAccess["roles"] : undefined;
  if (Array.isArray(realmRoles) && realmRoles.includes("platform-admin")) found.add("platform-admin");

  const groups = onlyOrganization(claims)?.["groups"];
  const tenantRoles = new Set(Array.isArray(groups) ? groups.flatMap((group: unknown) => ROLE_OF_GROUP.get(group) ?? []) : []);
  if (tenantRoles.size === 1) tenantRoles.forEach((role) => found.add(role));

  return APP_ROLES.filter((role) => found.has(role));
}

/** The organization claim as one alias, a list of aliases or an object keyed by alias. */
function aliasesOf(organization: unknown): string[] {
  const aliases: unknown[] = typeof organization === "string" ? [organization] : Array.isArray(organization) ? organization : isObject(organization) ? Object.keys(organization) : [];
  return aliases.filter((alias): alias is string => typeof alias === "string" && alias !== "");
}

/** Every organization the token names. A valid one has one at most; a renewal can bring two (tab-organization.ts). */
export const organizationsIn = (accessToken: string): string[] => aliasesOf(decodeJwtPayload(accessToken)["organization"]);

/** The tenant: the one organization of the claim. */
export function tenantFromClaims(claims: Claims): string | null {
  const aliases = aliasesOf(claims["organization"]);
  if (aliases.length > 1) throw new TokenError("The token belongs to more than one organization");
  return aliases[0] ?? null;
}

const firstText = (...values: unknown[]): string | null =>
  values.find((value): value is string => typeof value === "string" && value.trim() !== "") ?? null;

/** The user the app shows: roles and tenant from the access token, name and e-mail preferably from the ID token. */
export function userFromTokens(accessToken: string, idClaims: Claims = {}): AuthUser {
  const access = decodeJwtPayload(accessToken);
  const id = firstText(access["sub"], idClaims["sub"]);
  if (id === null) throw new TokenError("The access token has no subject");
  const username = firstText(idClaims["preferred_username"], access["preferred_username"]) ?? id;
  return {
    id,
    username,
    name: firstText(idClaims["name"], access["name"]) ?? username,
    email: firstText(idClaims["email"], access["email"]),
    roles: rolesFromClaims(access),
    tenantId: tenantFromClaims(access),
  };
}
