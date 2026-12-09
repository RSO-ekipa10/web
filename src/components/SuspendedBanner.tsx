import { useEffect, useState } from "react";
import { useApi } from "../api/ApiContext";
import { listMyOrganizations } from "../api/tenants";

/**
 * Says so while the organization of the session is suspended: its members can read and withdraw, the services refuse
 * everything else. Read once per organization; a failed read shows nothing, since the pages report their own errors.
 */
export function SuspendedBanner({ tenantId }: { tenantId: string }) {
  const api = useApi();
  const [suspended, setSuspended] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listMyOrganizations(api, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) setSuspended(page.items.some((item) => item.tenantId === tenantId && item.status === "suspended"));
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, tenantId]);

  if (!suspended) return null;
  return (
    <div className="notice-box" role="status">
      <p>
        <strong>This organization is suspended</strong> by the platform operator. You can still read everything and withdraw your credits; nothing
        else can be changed until it is reactivated.
      </p>
    </div>
  );
}
