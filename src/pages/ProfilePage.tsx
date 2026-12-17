import { Link, useLocation } from "react-router";
import { MEMBER_ROLE_LABELS } from "../api/tenants";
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

/** Who the user is, the organization of the session with the role in it (GET /v1/me), every membership, and how far a change has got. */
export function ProfilePage() {
  const { user } = useAuth();
  const location = useLocation();
  const { me, error, loading, phase, recheck, refreshNow } = useMe();
  const { organizations } = useOrganizations();
  const current = currentOrganization(organizations, user?.tenantId);
  const joined = (location.state as { joined?: { role?: string; tenantId?: string; created?: string } } | null)?.joined;

  return (
    <section aria-busy={loading}>
      <h1>Profile</h1>
      {joined ? (
        <p className="success" role="status">
          {joined.created ? `You created ${joined.created} and are its tenant admin.` : `You joined the organization${joined.role ? ` as ${joined.role}` : ""}.`}
        </p>
      ) : null}
      {joined?.tenantId ? <SwitchToNew tenantId={joined.tenantId} current={current} /> : null}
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
              {current ? (
                <>
                  {current.name} <span className="hint">{current.slug}</span> <code className="hint">{current.tenantId}</code>
                </>
              ) : me.tenantId ? (
                <code>{me.tenantId}</code>
              ) : organizations.length > 0 ? (
                "None in this session. Switch to one of your organizations below."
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
