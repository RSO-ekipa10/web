import type { SwitchTarget } from "./organization-switch";

/**
 * The organization this tab works in, kept next to its tokens. The identity provider holds one session for all tabs of a
 * browser and mixes the organization of the latest sign-in, whichever tab made it, into every later renewal: such a token
 * names two organizations, and its role belongs to the other one. A renewed token is therefore measured against this.
 * The name follows once the memberships are read, since a token has only the alias.
 */
export interface TabOrganization {
  alias: string;
  name: string | null;
}

const KEY = "chance.tab-organization";

export function tabOrganization(): TabOrganization | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<Record<keyof TabOrganization, unknown>> | null;
    if (typeof kept?.alias !== "string") return null;
    return { alias: kept.alias, name: typeof kept.name === "string" ? kept.name : null };
  } catch {
    // Storage turned off keeps no tokens either; what is no JSON is not ours.
    return null;
  }
}

export function rememberTabOrganization(organization: TabOrganization | null): void {
  try {
    if (organization === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify({ alias: organization.alias, name: organization.name }));
  } catch {
    // Nothing kept: a renewed token is taken as it comes.
  }
}

/** The name of the organization this tab is in; another one's is ignored. */
export function nameTabOrganization({ alias, name }: SwitchTarget): void {
  const kept = tabOrganization();
  if (kept?.alias === alias && kept.name !== name) rememberTabOrganization({ alias, name });
}
