import { MEMBER_ROLE_LABELS } from "../api/tenants";
import type { MyOrganization } from "../api/tenants";
import { useAuth } from "../auth/AuthContext";
import { ProblemDisplay } from "../components/ProblemDisplay";
import { StatusMessage } from "../components/StatusMessage";
import { Time } from "../components/Time";
import { useOrganizations } from "../organizations/OrganizationsContext";

const PENDING_NOTE = "Your newest organization is still being set up at the identity provider. Switching works again in a moment; the list checks by itself.";

/** Every membership with the role in it; the session's one is marked and any other is a sign-in away. */
export function MembershipList({ current }: { current: MyOrganization | null }) {
  const { login } = useAuth();
  const { organizations, identityPending, error, reload } = useOrganizations();

  if (organizations.length === 0) {
    if (!error) return null;
    return (
      <>
        <ProblemDisplay error={error} heading="Your organizations could not be loaded" />
        <button type="button" className="button button-quiet" onClick={reload}>
          Try again
        </button>
      </>
    );
  }
  return (
    <section aria-labelledby="your-organizations">
      <h2 id="your-organizations">Your organizations</h2>
      {identityPending ? <StatusMessage>{PENDING_NOTE}</StatusMessage> : null}
      <div className="table-wrap">
        <table aria-labelledby="your-organizations">
          <thead>
            <tr>
              <th scope="col">Organization</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              <th scope="col">Joined</th>
              <th scope="col">
                <span className="sr-only">Session</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {organizations.map((organization) => (
              <tr key={organization.alias}>
                <th scope="row">
                  {organization.name} <span className="hint">{organization.slug}</span>
                </th>
                <td data-label="Role">{MEMBER_ROLE_LABELS[organization.role]}</td>
                <td data-label="Status">
                  {organization.status === "suspended" ? <strong className="pill pill-suspended">Suspended</strong> : <span className="pill pill-active">Active</span>}
                </td>
                <td data-label="Joined">
                  <Time value={organization.joinedAt} />
                </td>
                <td>
                  {organization.alias === current?.alias ? (
                    <span className="pill pill-current">Current</span>
                  ) : (
                    <button
                      type="button"
                      className="button button-quiet"
                      aria-label={`Switch to ${organization.name}`}
                      disabled={identityPending}
                      onClick={() => void login("/profile", { organization: organization.alias })}
                    >
                      Switch
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** After a join or a new organization: the session stays where it was, so offer the new one once it can be signed in to. */
export function SwitchToNew({ tenantId, current }: { tenantId: string; current: MyOrganization | null }) {
  const { login } = useAuth();
  const { organizations, identityPending } = useOrganizations();
  const target = organizations.find((organization) => organization.tenantId === tenantId);

  if (!target || target.alias === current?.alias) return null;
  if (identityPending) return <StatusMessage>{`${target.name} is still being set up at the identity provider; you can switch to it in a moment.`}</StatusMessage>;
  return (
    <div className="actions">
      <button type="button" className="button" onClick={() => void login("/profile", { organization: target.alias })}>
        Switch to {target.name}
      </button>
    </div>
  );
}
