import { useRef, useState } from "react";
import { useLocation } from "react-router";
import { MEMBER_ROLE_LABELS } from "../api/tenants";
import type { MyOrganization } from "../api/tenants";
import { useAuth } from "../auth/AuthContext";
import { useSignIn } from "../auth/use-sign-in";
import { useConfig } from "../config/ConfigContext";
import { initialsOf } from "../lib/format";
import { currentOrganization, useOrganizations } from "../organizations/OrganizationsContext";
import { pathAfterSwitch } from "../organizations/return-path";
import { SignInStalled } from "./SignInStalled";

/** "Acme · Tenant admin": the role belongs to the membership, so it can differ from one organization to the next. */
export const membershipLabel = (organization: MyOrganization): string =>
  `${organization.name} · ${MEMBER_ROLE_LABELS[organization.role]}${organization.status === "suspended" ? " (suspended)" : ""}`;

/**
 * The organization of the session, in the header. A token names one organization (token contract v2), so another one
 * means signing in again for it; the identity provider's session answers without a form and the browser comes back to
 * the same page, or to its list when the page belongs to the old organization. A suspended organization can be picked
 * as well (ADR-066): its members still read and withdraw there, and its label says it is suspended. Nothing for a user
 * without memberships, the name alone for one.
 *
 * Some browsers change a closed select at every arrow key. Whoever chooses with the keyboard therefore confirms with a
 * button; signing in at once would never let them past the next organization in the list.
 */
export function OrganizationSwitcher() {
  const { user } = useAuth();
  const { signIn, failed } = useSignIn();
  const { organizations, identityPending } = useOrganizations();
  const { pathname, search } = useLocation();
  const config = useConfig();
  const current = currentOrganization(organizations, user?.tenantId);
  const byKey = useRef(false);
  /** The alias chosen with a key, until the button confirms it. */
  const [picked, setPicked] = useState<string | null>(null);
  const switchTo = (alias: string) => {
    const chosen = organizations.find((organization) => organization.alias === alias);
    if (chosen && chosen.alias !== current?.alias) signIn(pathAfterSwitch(pathname, search, config), { organization: chosen });
  };

  if (organizations.length === 0) return null;
  const mark = (
    <span className="organization-mark" aria-hidden="true">
      {initialsOf(current?.name ?? "?")}
    </span>
  );
  if (organizations.length === 1 && current) {
    return (
      <div className="organization">
        {mark}
        <span className="organization-name">{current.name}</span>
      </div>
    );
  }
  return (
    <>
      <div className="organization organization-switcher">
        {mark}
        <label htmlFor="organization-switcher" className="sr-only">
          Organization
        </label>
        <select
          id="organization-switcher"
          value={picked ?? current?.alias ?? ""}
          // A sign-in to a membership the identity provider does not hold yet fails; the list reads again until it does.
          disabled={identityPending}
          title={identityPending ? "Your newest organization is still being set up" : undefined}
          onPointerDown={() => (byKey.current = false)}
          onKeyDown={() => (byKey.current = true)}
          onChange={(event) => {
            const { value } = event.target;
            if (byKey.current) setPicked(value === current?.alias ? null : value);
            else switchTo(value);
          }}
        >
          {current ? null : (
            <option value="" disabled>
              Choose an organization
            </option>
          )}
          {organizations.map((organization) => (
            <option key={organization.alias} value={organization.alias}>
              {membershipLabel(organization)}
            </option>
          ))}
        </select>
      </div>
      {picked === null ? null : (
        <button type="button" className="button button-quiet" disabled={identityPending} onClick={() => switchTo(picked)}>
          Switch
        </button>
      )}
      {failed ? <SignInStalled /> : null}
    </>
  );
}
