import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { joinByShareLink } from "../../api/tenants";
import { ChangeProblem } from "../../components/ChangeProblem";
import { StatusMessage } from "../../components/StatusMessage";
import { useFocusBack } from "../../lib/focus";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";
import type { JoinedState } from "../../organizations/joined";
import { useOrganizations } from "../../organizations/OrganizationsContext";

/** What the user can do about a refusal; the service's own words say what happened. */
function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 404) return "The link ended in the meantime. Ask the person who sent it for a new one.";
  if (error.code === "tenant_suspended") return "The link works again once the platform operator reactivates the organization.";
  if (error.code === "share_links_not_enabled") return "Ask an admin of the organization for an invite code instead.";
  if (error.code === "share_link_not_permitted") return "Ask the person who sent it for a link to your address.";
  return null;
}

/**
 * Joining the organization of a shared market (POST /v1/share-joins), as a trader. As after an invite code, the profile
 * then waits until the identity provider has the membership and moves the session; from there it goes on to the market.
 * Sending it again is safe, so a join without an answer needs no key.
 */
export function JoinByLink({ token, name }: { token: string; name: string }) {
  const api = useApi();
  const navigate = useNavigate();
  const { handOver } = useOrganizations();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ChangeFailure | null>(null);
  const tries = useLostTries();
  const button = useRef<HTMLButtonElement>(null);
  useFocusBack(busy, button);

  async function join() {
    setBusy(true);
    setFailure(null);
    try {
      const { role, tenantId, marketId, joined } = await joinByShareLink(api, token);
      handOver();
      const state: JoinedState = { role, tenantId, marketId, already: !joined };
      void navigate("/profile", { state: { joined: state } });
    } catch (error) {
      setFailure(tries.failed("join", error));
      setBusy(false);
    }
  }

  const advice = adviceFor(failure?.error);
  return (
    <>
      <p>With this link you can join {name}. You become a trader there and trade with credits of that organization only.</p>
      <div className="actions">
        <button type="button" className="button" ref={button} disabled={busy} onClick={() => void join()}>
          Join {name} and open the market
        </button>
      </div>
      {busy ? <StatusMessage>{`Joining ${name}...`}</StatusMessage> : null}
      {failure ? <ChangeProblem failure={failure} refused="You could not join" done="you joined" again="Press the button again. If you are a member already, that changes nothing." showTitle={false} /> : null}
      {advice ? <p>{advice}</p> : null}
    </>
  );
}
