import { currentOrganization, useOrganizations } from "../organizations/OrganizationsContext";

/**
 * Says so while the organization of the session is suspended: its members can read and withdraw, the services refuse
 * everything else. From the shared list of memberships; while it cannot be read nothing shows, since the pages report
 * their own errors.
 */
export function SuspendedBanner({ tenantId }: { tenantId: string }) {
  const { organizations } = useOrganizations();
  if (currentOrganization(organizations, tenantId)?.status !== "suspended") return null;
  return (
    <div className="notice-box" role="status">
      <p>
        <strong>This organization is suspended</strong> by the platform operator. You can still read everything and withdraw your credits; nothing
        else can be changed until it is reactivated.
      </p>
    </div>
  );
}
