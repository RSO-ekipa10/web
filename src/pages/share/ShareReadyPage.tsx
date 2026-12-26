import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../auth/AuthContext";
import { isUuid } from "../../lib/ids";
import { currentOrganization, useOrganizations } from "../../organizations/OrganizationsContext";
import { CreditsHint, OpenMarket } from "./parts";

/**
 * Where a join with a share link ends: the session is in the market's organization now, so its market and its wallet are
 * open. A refused switch, or a later one to another organization, leaves the session elsewhere, where that market is
 * not to be found.
 */
export function ShareReadyPage() {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  const [search] = useSearchParams();
  const marketId = search.get("market") ?? "";
  const name = currentOrganization(organizations, user?.tenantId)?.name ?? "the organization";

  if (!user?.tenantId || user.tenantId !== search.get("organization")) {
    return (
      <section className="content-narrow">
        <h1>The shared market is in another organization</h1>
        <p>
          Your session is not in the organization of that market. Switch to it on <Link to="/profile">your profile</Link>; the market is then in its list.
        </p>
      </section>
    );
  }
  return (
    <section className="content-narrow">
      <h1>You are in {name}</h1>
      <p>Your session is in {name} now, and the shared market is open to you.</p>
      {isUuid(marketId) ? (
        <OpenMarket marketId={marketId} />
      ) : (
        <div className="actions">
          <Link className="button" to="/markets">
            Go to the markets
          </Link>
        </div>
      )}
      <CreditsHint organization={name} />
    </section>
  );
}
