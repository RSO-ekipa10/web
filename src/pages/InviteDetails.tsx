import { MEMBER_ROLE_LABELS } from "../api/tenants";
import type { Invite } from "../api/tenants";
import { Time } from "../components/Time";

/** What an invite gives, to how many people and until when; the code itself stays out. */
export function InviteDetails({ invite }: { invite: Pick<Invite, "role" | "maxUses" | "expiresAt"> }) {
  return (
    <dl className="details">
      <dt>Role</dt>
      <dd>{MEMBER_ROLE_LABELS[invite.role]}</dd>
      <dt>Can be used by</dt>
      <dd>{invite.maxUses === 1 ? "1 person" : `${invite.maxUses} people`}</dd>
      <dt>Expires</dt>
      <dd>
        <Time value={invite.expiresAt} />
      </dd>
    </dl>
  );
}
