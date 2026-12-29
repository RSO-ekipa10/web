import { ErrorResponse } from "oidc-client-ts";

/** The organization a sign-in moves the session into: the alias for the scope, the name for what the user is told. */
export interface SwitchTarget {
  alias: string;
  name: string;
}

/** Stands in for the name where only the alias is known: a token has no names. */
export const UNNAMED_ORGANIZATION = "your organization";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

// Both states come from storage (the library's, the history's), so their shape is checked, not assumed.
function targetAt(holder: unknown, key: string): SwitchTarget | null {
  const target = isObject(holder) ? holder[key] : undefined;
  if (!isObject(target) || typeof target["alias"] !== "string" || typeof target["name"] !== "string") return null;
  return { alias: target["alias"], name: target["name"] };
}

/** The organization a sign-in switches to, from its login state, which the library hands back with the answer. */
export const switchTargetOf = (signinState: unknown): SwitchTarget | null => targetAt(signinState, "switchTo");

/**
 * Keycloak (26.8) has two answers to a switch the user may not make. An alias it has no organization for is the error
 * answer invalid_scope. For an organization the user is not a member of, or no longer, it asks for the password again
 * and then leaves the scope out: that sign-in succeeds with a token that names no organization.
 */
export function refusedSwitchIn(error: unknown): SwitchTarget | null {
  return error instanceof ErrorResponse && error.error === "invalid_scope" ? switchTargetOf(error.state) : null;
}

/** The location state of the page a refused switch comes back to; the next page has none. */
export const refusedSwitchState = (target: SwitchTarget) => ({ refusedSwitch: target });

export const refusedSwitchOf = (locationState: unknown): SwitchTarget | null => targetAt(locationState, "refusedSwitch");

export const refusedSwitchMessage = (name: string): string => `Could not switch to ${name}: you are not a member of it any more.`;
