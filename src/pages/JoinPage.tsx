import { useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../api/ApiContext";
import { ApiError } from "../api/errors";
import { INVITE_CODE_MAX, INVITE_CODE_MIN, acceptInvite } from "../api/tenants";
import { ChangeProblem } from "../components/ChangeProblem";
import { Field } from "../components/Field";
import { StatusMessage } from "../components/StatusMessage";
import { useLostTries } from "../lib/lost-tries";
import type { ChangeFailure } from "../lib/lost-tries";
import type { JoinedState } from "../organizations/joined";
import { useOrganizations } from "../organizations/OrganizationsContext";

/** What the user can do about a refusal; the service's own words say what happened. */
function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "tenant_suspended") return "Invites to a suspended organization work again once the platform operator reactivates it.";
  if (error.status === 404) return "Check the code for typing mistakes, or ask the admin of the organization to send it again.";
  if (error.status === 410) return "Ask the admin of the organization for a new invite code.";
  return null;
}

/** Joining an organization with the invite code its tenant admin handed over (POST /v1/invites/accept). */
export function JoinPage() {
  const api = useApi();
  const navigate = useNavigate();
  const { organizations, loading, error: listError, handOver } = useOrganizations();
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ChangeFailure | null>(null);
  const tries = useLostTries();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = code.trim();
    setFailure(null);
    if (trimmed.length < INVITE_CODE_MIN || trimmed.length > INVITE_CODE_MAX) {
      setFieldError(`An invite code has ${INVITE_CODE_MIN} to ${INVITE_CODE_MAX} characters. Paste it exactly as you received it.`);
      return;
    }
    setFieldError(null);
    setBusy(true);
    // tenants answers a repeated accept exactly like a join, so only the memberships known before tell them apart; a list
    // that could not be read tells nothing, and the profile then neither says "joined" nor moves the session.
    const memberOf = listError ? null : new Set(organizations.map((organization) => organization.tenantId));
    try {
      const { role, tenantId } = await acceptInvite(api, trimmed);
      // The token carries the organization only once the identity provider has it; the profile page waits for that and
      // then moves the session, and the list of memberships learns the new one now.
      handOver();
      const joined: JoinedState = { role, tenantId, already: memberOf ? memberOf.has(tenantId) : undefined };
      void navigate("/profile", { state: { joined } });
    } catch (error) {
      setFailure(tries.failed(trimmed, error));
      setBusy(false);
    }
  }

  const advice = adviceFor(failure?.error);
  return (
    <section className="content-narrow">
      <h1>Join an organization</h1>
      <p>Enter the invite code a tenant admin gave you.</p>
      <form onSubmit={(event) => void submit(event)} noValidate aria-busy={busy || loading}>
        <Field id="invite-code" label="Invite code" error={fieldError}>
          {(control) => (
            <input
              {...control}
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
            />
          )}
        </Field>
        {/* Held until the memberships are read: before that a repeated join looks like a new one. */}
        <button type="submit" className="button" disabled={busy || loading}>
          Join
        </button>
      </form>
      {busy ? <StatusMessage>Joining...</StatusMessage> : null}
      {failure ? <ChangeProblem failure={failure} refused="You could not join" done="you joined" again="Press Join again. If you are a member already, that changes nothing." showTitle={false} /> : null}
      {advice ? <p>{advice}</p> : null}
    </section>
  );
}
