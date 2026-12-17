import { Link, useLocation } from "react-router";
import { MEMBER_ROLE_LABELS } from "../api/tenants";
import type { MemberRole, MyOrganization } from "../api/tenants";
import { useAuth } from "../auth/AuthContext";
import { ROLE_LABELS } from "../auth/roles";
import { ProblemDisplay } from "../components/ProblemDisplay";
import { StatusMessage } from "../components/StatusMessage";
import { initialsOf } from "../lib/format";
import { currentOrganization, useOrganizations } from "../organizations/OrganizationsContext";
import { MembershipList, SwitchToNew } from "./MembershipList";
import { useMe } from "./use-me";
import type { SyncPhase } from "./use-me";

function SyncNotice({ phase, onRecheck, onRefresh }: { phase: SyncPhase; onRecheck: () => void; onRefresh: () => void }) {
  switch (phase) {
    case "waiting":
      return <StatusMessage>Your tenant or role is being set up at the identity provider. This page asks again every few seconds; there is nothing to do.</StatusMessage>;
    case "refreshing":
      return <StatusMessage>Refreshing your session so it carries your latest tenant and role...</StatusMessage>;
    case "gave-up":
      return (
        <div className="notice-box" role="status">
          <p>The identity provider has not caught up yet. This can take a minute.</p>
          <div className="actions">
            <button type="button" className="button" onClick={onRecheck}>
              Check again
            </button>
            <button type="button" className="button button-quiet" onClick={onRefresh}>
              Refresh your session
            </button>
          </div>
        </div>
      );
    case "stale":
      return (
        <div className="notice-box" role="status">
          <p>Your session does not show your latest tenant or role yet. Refresh it; if that does not help, sign out and sign in again.</p>
          <div className="actions">
            <button type="button" className="button" onClick={onRefresh}>
              Refresh your session
            </button>
          </div>
        </div>
      );
    case "in-sync":
      return null;
  }
}

/** What the join or the new organization page hands over in the location's state. */
export interface JoinedState {
  role?: MemberRole;
  tenantId?: string;
  /** The name of an organization just created. */
  created?: string;
  /** Whether the user was a member already, so the invite changed nothing; missing when the list could not tell. */
  already?: boolean;
  /** This history entry moved the session once; coming back to it must not undo a switch made since. */
  moved?: boolean;
}

/** The line over the profile after a join; the list may not have the new organization yet, so the name can be missing. */
function joinedMessage(joined: JoinedState, organizations: readonly MyOrganization[]): string {
  if (joined.created) return `You created ${joined.created} and are its tenant admin.`;
  const name = organizations.find((organization) => organization.tenantId === joined.tenantId)?.name ?? "the organization";
  const role = joined.role ? MEMBER_ROLE_LABELS[joined.role] : null;
  if (joined.already === true) return `You are already a member of ${name}${role ? ` (${role})` : ""}; nothing changed.`;
  const as = role ? ` as ${role}` : "";
  return joined.already === false ? `You joined ${name}${as}.` : `You are a member of ${name}${as}.`;
}

/** Who the user is, the organization of the session with the role in it (GET /v1/me), every membership, and how far a change has got. */
export function ProfilePage() {
  const { user } = useAuth();
  const location = useLocation();
  const { me, error, loading, phase, recheck, refreshNow } = useMe();
  const { organizations } = useOrganizations();
  const current = currentOrganization(organizations, user?.tenantId);
  const joined = (location.state as { joined?: JoinedState } | null)?.joined;
  // A token without an organization still has one in the database (GET /v1/me), named from the list when it is there.
  const shown = current ?? currentOrganization(organizations, me?.tenantId);

  return (
    <section aria-busy={loading}>
      <h1>Profile</h1>
      {joined ? (
        <p className="success" role="status">
          {joinedMessage(joined, organizations)}
        </p>
      ) : null}
      {joined?.tenantId ? <SwitchToNew joined={joined} current={current} /> : null}
      {error ? (
        <>
          <ProblemDisplay error={error} heading="Your profile could not be loaded" />
          <button type="button" className="button button-quiet" onClick={recheck}>
            Try again
          </button>
        </>
      ) : null}
      {loading && !me ? <StatusMessage>Loading your profile...</StatusMessage> : null}
      {me ? (
        <div className="card profile-card">
          <span className="avatar avatar-large" aria-hidden="true">
            {initialsOf(user?.name ?? "")}
          </span>
          <dl className="details">
            <dt>Name</dt>
            <dd>{user?.name}</dd>
            {user?.email ? (
              <>
                <dt>E-mail</dt>
                <dd>{user.email}</dd>
              </>
            ) : null}
            <dt>User id</dt>
            <dd>
              <code>{me.userId}</code>
            </dd>
            <dt>Organization</dt>
            <dd>
              {shown ? (
                <>
                  {shown.name} <span className="hint">{shown.slug}</span> <code className="hint">{shown.tenantId}</code>
                </>
              ) : me.tenantId ? (
                <code>{me.tenantId}</code>
              ) : organizations.length > 0 ? (
                "None in this session. Switch to one of your organizations below."
              ) : user?.roles.includes("platform-admin") ? (
                // Joining and creating are closed to this role.
                "None. Platform admins run the platform and are not members of organizations."
              ) : (
                <>
                  None yet. With an invite code you can <Link to="/join">join an organization</Link>, or{" "}
                  <Link to="/organizations/new">create your own</Link>.
                </>
              )}
            </dd>
            <dt>Role in the organization</dt>
            <dd>{me.role ? MEMBER_ROLE_LABELS[me.role] : "None"}</dd>
            {user?.roles.includes("platform-admin") ? (
              <>
                <dt>Platform role</dt>
                <dd>{ROLE_LABELS["platform-admin"]}</dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}
      {me ? <SyncNotice phase={phase} onRecheck={recheck} onRefresh={refreshNow} /> : null}
      <MembershipList current={current} />
    </section>
  );
}
