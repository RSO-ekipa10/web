import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { changeMemberRole, MEMBER_ROLES, MEMBER_ROLE_LABELS } from "../../api/tenants";
import type { Member, MemberRole, Membership } from "../../api/tenants";
import { ChangeProblem } from "../../components/ChangeProblem";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { focusLost } from "../../lib/focus";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";

interface MemberRowProps {
  tenantId: string;
  member: Member;
  isSelf: boolean;
  /** The caller is the tenant's only tenant admin: their own role cannot change until another member is one. */
  onlyAdmin?: boolean;
  /** The organization is suspended: tenants refuses every role change (403 tenant_suspended). */
  locked?: boolean;
  onChanged: (membership: Membership) => void;
}

type Outcome = { kind: "none" } | { kind: "saving" } | { kind: "saved"; role: MemberRole } | { kind: "failed"; failure: ChangeFailure };

/** A member and the role picker; the outcome of a change shows in a row of its own under it. */
export function MemberRow({ tenantId, member, isSelf, onlyAdmin = false, locked = false, onChanged }: MemberRowProps) {
  const api = useApi();
  const [picked, setPicked] = useState<MemberRole>(member.role);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "none" });
  const tries = useLostTries();
  const saving = outcome.kind === "saving";
  const picker = useRef<HTMLSelectElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const before = useRef(outcome.kind);

  // Saving disables the button, which loses the focus to the page; after the answer the row's picker takes it.
  useEffect(() => {
    const was = before.current;
    before.current = outcome.kind;
    if (was !== "saving" || outcome.kind === "saving") return;
    if (focusLost() || document.activeElement === saveButton.current) picker.current?.focus();
  }, [outcome.kind]);

  async function save() {
    setOutcome({ kind: "saving" });
    try {
      const membership = await changeMemberRole(api, tenantId, member.userId, picked);
      tries.settled();
      setOutcome({ kind: "saved", role: membership.role });
      onChanged(membership);
    } catch (error) {
      // E.g. demoting the last tenant admin: the service says why, and the picker goes back to the real role. After a lost
      // answer nobody knows which one that is, and the choice stays to be saved again.
      const failure = tries.failed(picked, error);
      if (!failure.unknown) setPicked(member.role);
      setOutcome({ kind: "failed", failure });
    }
  }

  return (
    <>
      <tr>
        <th scope="row">
          <code>{member.userId}</code>
          {isSelf ? <span className="badge">you</span> : null}
        </th>
        <td data-label="Role">{MEMBER_ROLE_LABELS[member.role]}</td>
        <td data-label="Joined">
          <Time value={member.joinedAt} />
        </td>
        <td data-label="New role">
          <div className="inline-form">
            <select
              ref={picker}
              aria-label={`Role for ${member.userId}`}
              aria-describedby={onlyAdmin ? `only-admin-${member.userId}` : undefined}
              value={picked}
              disabled={saving || onlyAdmin || locked}
              onChange={(event) => setPicked(event.target.value as MemberRole)}
            >
              {MEMBER_ROLES.map((value) => (
                <option key={value} value={value}>
                  {MEMBER_ROLE_LABELS[value]}
                </option>
              ))}
            </select>
            <button
              type="button"
              ref={saveButton}
              className="button button-quiet"
              aria-label={`Save the role of ${member.userId}`}
              disabled={saving || onlyAdmin || locked || picked === member.role}
              onClick={() => void save()}
            >
              Save
            </button>
          </div>
        </td>
      </tr>
      {onlyAdmin ? (
        <tr className="row-note">
          <td colSpan={4}>
            <p id={`only-admin-${member.userId}`}>You are the only tenant admin. Make another member tenant admin first, then you can change your own role.</p>
          </td>
        </tr>
      ) : null}
      {outcome.kind === "none" ? null : (
        <tr className="row-note">
          <td colSpan={4}>
            {outcome.kind === "saving" ? <StatusMessage>Saving the role...</StatusMessage> : null}
            {outcome.kind === "saved" ? (
              <p role="status" className="success">
                Saved: {MEMBER_ROLE_LABELS[outcome.role]}. The member&apos;s current session keeps the old role until it renews, at most 5 minutes.
              </p>
            ) : null}
            {outcome.kind === "failed" ? <ChangeProblem failure={outcome.failure} refused="The role was not changed" done="the role was changed" again="Save it again to be sure. Doing it twice changes nothing." /> : null}
          </td>
        </tr>
      )}
    </>
  );
}
