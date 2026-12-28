import { useCallback, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError, isOutcomeUnknown } from "../../api/errors";
import { createInvite, INVITE_EXPIRY_HOURS, INVITE_MAX_USES, listInvites, MEMBER_ROLES, MEMBER_ROLE_LABELS } from "../../api/tenants";
import type { Invite, MemberRole } from "../../api/tenants";
import { useAuth } from "../../auth/AuthContext";
import { Field } from "../../components/Field";
import { OneTimeCode } from "../../components/OneTimeCode";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { parseWholeNumber } from "../../lib/numbers";
import { usePagedList } from "../../lib/use-paged-list";
import { currentOrganization, useCurrentSuspended, useOrganizations } from "../../organizations/OrganizationsContext";
import { InviteDetails } from "../InviteDetails";
import { OpenInvites } from "./OpenInvites";

const USES_ERROR = `Enter a whole number from ${INVITE_MAX_USES.min} to ${INVITE_MAX_USES.max}.`;
const HOURS_ERROR = `Enter a whole number of hours from ${INVITE_EXPIRY_HOURS.min} to ${INVITE_EXPIRY_HOURS.max}.`;

/** What the admin can do about a refusal; the problem display gives the service's own words. */
function adviceFor(error: unknown) {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "tenant_suspended") return "Your organization is suspended: no invites until the platform operator reactivates it.";
  // A tenant reported missing, or a role refused, usually means the session is older than the membership or the role.
  if (error.status === 404 || error.status === 403) {
    return (
      <>
        Your session may not show your latest tenant or role yet. Refresh it on the <Link to="/profile">profile</Link> page and try again.
      </>
    );
  }
  return null;
}

/** A tenant admin makes invite codes for their own tenant, each on screen once, and revokes the ones still open. */
export function InvitesPage() {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  // An admin of several organizations must see which one the code opens.
  const organization = currentOrganization(organizations, user?.tenantId);
  return (
    <section>
      <h1>Invites</h1>
      {organization ? <p className="page-lede">{`For ${organization.name}`}</p> : null}
      <p>Whoever enters an invite code joins your tenant with the role it gives. Only a hash of the code is stored, so write it down when it appears.</p>
      {/* The route needs a tenant; the guard keeps everyone else out before this renders. */}
      {user?.tenantId ? <Invites tenantId={user.tenantId} userId={user.id} /> : null}
    </section>
  );
}

function Invites({ tenantId, userId }: { tenantId: string; userId: string }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listInvites(api, tenantId, cursor, signal), [api, tenantId]);
  const list = usePagedList(fetchPage);
  return (
    <>
      <InviteForm tenantId={tenantId} onAnswered={list.reload} />
      <OpenInvites tenantId={tenantId} userId={userId} list={list} />
    </>
  );
}

function InviteForm({ tenantId, onAnswered }: { tenantId: string; onAnswered: () => void }) {
  const api = useApi();
  const suspended = useCurrentSuspended();
  const [role, setRole] = useState<MemberRole>("trader");
  const [uses, setUses] = useState(String(INVITE_MAX_USES.default));
  const [hours, setHours] = useState(String(INVITE_EXPIRY_HOURS.default));
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);

  const maxUses = parseWholeNumber(uses, INVITE_MAX_USES.min, INVITE_MAX_USES.max);
  const expiresInHours = parseWholeNumber(hours, INVITE_EXPIRY_HOURS.min, INVITE_EXPIRY_HOURS.max);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    setFailure(null);
    if (maxUses === null || expiresInHours === null) return;
    setSending(true);
    try {
      setInvite(await createInvite(api, tenantId, { role, maxUses, expiresInHours }));
    } catch (error) {
      setFailure(error);
    } finally {
      setSending(false);
      // After a failure too: a request whose answer was lost may have made one.
      onAnswered();
    }
  }

  const advice = failure ? adviceFor(failure) : null;
  return (
    <>
      <form className="card" noValidate aria-busy={sending} onSubmit={(event) => void submit(event)}>
        <Field id="invite-role" label="Role">
          {(control) => (
            <select {...control} value={role} onChange={(event) => setRole(event.target.value as MemberRole)}>
              {MEMBER_ROLES.map((value) => (
                <option key={value} value={value}>
                  {MEMBER_ROLE_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id="invite-uses" label="Number of people" error={checked && maxUses === null ? USES_ERROR : null}>
          {(control) => (
            <input {...control} type="number" inputMode="numeric" min={INVITE_MAX_USES.min} max={INVITE_MAX_USES.max} value={uses} onChange={(event) => setUses(event.target.value)} />
          )}
        </Field>
        <Field id="invite-hours" label="Valid for (hours)" hint={`At most ${INVITE_EXPIRY_HOURS.max} hours, which is 30 days.`} error={checked && expiresInHours === null ? HOURS_ERROR : null}>
          {(control) => (
            <input
              {...control}
              type="number"
              inputMode="numeric"
              min={INVITE_EXPIRY_HOURS.min}
              max={INVITE_EXPIRY_HOURS.max}
              value={hours}
              onChange={(event) => setHours(event.target.value)}
            />
          )}
        </Field>
        <button type="submit" ref={createButton} className="button" disabled={sending || suspended}>
          Create invite
        </button>
        {suspended ? <p className="hint">No new invites while the organization is suspended.</p> : null}
        {sending ? <StatusMessage>Creating the invite...</StatusMessage> : null}
      </form>
      {failure && isOutcomeUnknown(failure) ? (
        <ProblemDisplay
          error={failure}
          heading="It is not known yet whether the invite was created"
          advice="If it was, it is among the open invites below. Its code is lost, so revoke it there and create another one."
        />
      ) : failure ? (
        <ProblemDisplay error={failure} heading="No invite was created" />
      ) : null}
      {advice ? <p className="hint">{advice}</p> : null}
      {invite ? (
        <OneTimeCode
          title="Invite code"
          code={invite.code}
          onDismiss={() => {
            // The box with the focus goes away; the next invite starts where this one did.
            createButton.current?.focus();
            setInvite(null);
          }}
        >
          <InviteDetails invite={invite} />
        </OneTimeCode>
      ) : null}
    </>
  );
}
