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
 */
export function OrganizationSwitcher() {
  const { user } = useAuth();
  const { signIn, failed } = useSignIn();
  const { organizations, identityPending } = useOrganizations();
  const { pathname, search } = useLocation();
  const config = useConfig();
  const current = currentOrganization(organizations, user?.tenantId);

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
          value={current?.alias ?? ""}
          // A sign-in to a membership the identity provider does not hold yet fails; the list reads again until it does.
          disabled={identityPending}
          title={identityPending ? "Your newest organization is still being set up" : undefined}
          onChange={(event) => {
            const chosen = organizations.find((organization) => organization.alias === event.target.value);
            if (chosen && chosen.alias !== current?.alias) signIn(pathAfterSwitch(pathname, search, config), { organization: chosen });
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
      {failed ? <SignInStalled /> : null}
    </>
  );
}
