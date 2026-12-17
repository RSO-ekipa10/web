import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { createInvite, INVITE_EXPIRY_HOURS, INVITE_MAX_USES, MEMBER_ROLES, MEMBER_ROLE_LABELS } from "../../api/tenants";
import type { Invite, MemberRole } from "../../api/tenants";
import { useAuth } from "../../auth/AuthContext";
import { Field } from "../../components/Field";
import { OneTimeCode } from "../../components/OneTimeCode";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { parseWholeNumber } from "../../lib/numbers";
import { currentOrganization, useCurrentSuspended, useOrganizations } from "../../organizations/OrganizationsContext";
import { InviteDetails } from "../InviteDetails";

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

/** A tenant admin makes an invite code for their own tenant; the code is on screen once. */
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
      {user?.tenantId ? <InviteForm tenantId={user.tenantId} /> : null}
    </section>
  );
}

function InviteForm({ tenantId }: { tenantId: string }) {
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
      {failure ? <ProblemDisplay error={failure} heading="No invite was created" /> : null}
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
