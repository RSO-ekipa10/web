import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { MEMBER_ROLE_LABELS, revokeInvite } from "../../api/tenants";
import type { OpenInvite } from "../../api/tenants";
import { ChangeProblem } from "../../components/ChangeProblem";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { focusLost } from "../../lib/focus";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";
import type { PagedList } from "../../lib/use-paged-list";

interface OpenInvitesProps {
  tenantId: string;
  userId: string;
  list: PagedList<OpenInvite>;
}

/**
 * The invites that still let somebody in, each to revoke, also while the organization is suspended: their codes work again
 * after it. tenants keeps only hashes of the codes, so a lost code is not shown here; its invite can only be revoked.
 */
export function OpenInvites({ tenantId, userId, list }: OpenInvitesProps) {
  return (
    <section aria-labelledby="open-invites">
      <h2 id="open-invites">Open invites</h2>
      <InviteTable tenantId={tenantId} userId={userId} list={list} />
    </section>
  );
}

function InviteTable({ tenantId, userId, list }: OpenInvitesProps) {
  if (list.phase === "loading") return <StatusMessage>Loading the open invites...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the open invites" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) return <p>No invite is open.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Open invites, oldest first</caption>
          <thead>
            <tr>
              <th scope="col">Role</th>
              <th scope="col">Places left</th>
              <th scope="col">Made</th>
              <th scope="col">Expires</th>
              <th scope="col">
                <span className="sr-only">Revoke</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((invite) => (
              <InviteRow key={invite.id} tenantId={tenantId} invite={invite} isOwn={invite.createdBy === userId} />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more invites" />
    </>
  );
}

type Step = { kind: "idle" } | { kind: "asking" } | { kind: "revoking" } | { kind: "revoked" } | { kind: "failed"; failure: ChangeFailure };

function InviteRow({ tenantId, invite, isOwn }: { tenantId: string; invite: OpenInvite; isOwn: boolean }) {
  const api = useApi();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const tries = useLostTries();
  const row = useRef<HTMLTableRowElement>(null);
  const revoke = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const before = useRef(step.kind);

  // The question takes the focus. Once it is gone the button that asked has it again, or the row when the invite ended.
  useEffect(() => {
    const was = before.current;
    before.current = step.kind;
    if (step.kind === "asking") confirm.current?.focus();
    else if (was !== step.kind && step.kind !== "revoking" && focusLost()) (revoke.current ?? row.current)?.focus();
  }, [step.kind]);

  async function run() {
    setStep({ kind: "revoking" });
    try {
      await revokeInvite(api, tenantId, invite.id);
      setStep({ kind: "revoked" });
    } catch (error) {
      setStep({ kind: "failed", failure: tries.failed("revoke", error) });
    }
  }

  const asking = step.kind === "asking" || step.kind === "revoking";
  return (
    <>
      <tr ref={row} tabIndex={-1}>
        <td data-label="Role">{MEMBER_ROLE_LABELS[invite.role]}</td>
        <td data-label="Places left">{invite.usesLeft}</td>
        <td data-label="Made">
          <Time value={invite.createdAt} />
          <span className="cell-note">{isOwn ? "by you" : "by another tenant admin"}</span>
        </td>
        <td data-label="Expires">
          <Time value={invite.expiresAt} />
        </td>
        <td>
          {step.kind === "revoked" ? <span className="pill pill-closed">Revoked</span> : null}
          {step.kind === "idle" || step.kind === "failed" ? (
            <button type="button" ref={revoke} className="button button-quiet" onClick={() => setStep({ kind: "asking" })}>
              Revoke
            </button>
          ) : null}
        </td>
      </tr>
      {asking || step.kind === "failed" ? (
        <tr className="row-note">
          <td colSpan={5}>
            {asking ? (
              <div role="group" aria-label="Confirm" className="confirm">
                <p>Its code stops working at once, also for those who already have it. Whoever joined with it stays a member.</p>
                <div className="actions">
                  <button type="button" ref={confirm} className="button" disabled={step.kind === "revoking"} onClick={() => void run()}>
                    Revoke the invite
                  </button>
                  <button type="button" className="button button-quiet" disabled={step.kind === "revoking"} onClick={() => setStep({ kind: "idle" })}>
                    Keep it
                  </button>
                </div>
              </div>
            ) : null}
            {step.kind === "revoking" ? <StatusMessage>Revoking the invite...</StatusMessage> : null}
            {step.kind === "failed" ? <ChangeProblem failure={step.failure} refused="The invite was not revoked" done="the invite was revoked" again="Revoke it again to be sure. Doing it twice changes nothing." /> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
