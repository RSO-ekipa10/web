import { useCallback, useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { listMembers } from "../../api/tenants";
import { useAuth } from "../../auth/AuthContext";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { usePagedList } from "../../lib/use-paged-list";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { MemberRow } from "./MemberRow";

/** A tenant admin sees who belongs to the tenant and changes roles. The service knows user ids only, no names. */
export function MembersPage() {
  const { user } = useAuth();
  const suspended = useCurrentSuspended();
  return (
    <section>
      <h1>Members</h1>
      <p>Pick a new role and save it. An organization always keeps at least one tenant admin.</p>
      {suspended ? <p className="hint">No role changes while the organization is suspended.</p> : null}
      {user?.tenantId ? <MemberTable tenantId={user.tenantId} selfId={user.id} locked={suspended} /> : null}
    </section>
  );
}

/**
 * Whether the caller is the tenant's only tenant admin: two admins at most are asked for, which is enough to know.
 * Read again after every role change. Unknown (false) until the answer is in; the service refuses anyway (409).
 */
function useOnlyAdmin(tenantId: string, selfId: string): [boolean, () => void] {
  const api = useApi();
  const [onlyAdmin, setOnlyAdmin] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    listMembers(api, tenantId, null, controller.signal, { role: "tenant-admin", limit: 2 }).then(
      (page) => {
        if (!controller.signal.aborted) setOnlyAdmin(page.items.length === 1 && page.items[0]?.userId === selfId);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, tenantId, selfId, round]);
  return [onlyAdmin, useCallback(() => setRound((value) => value + 1), [])];
}

function MemberTable({ tenantId, selfId, locked }: { tenantId: string; selfId: string; locked: boolean }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listMembers(api, tenantId, cursor, signal), [api, tenantId]);
  const list = usePagedList(fetchPage);
  const [onlyAdmin, recheckAdmins] = useOnlyAdmin(tenantId, selfId);

  if (list.phase === "loading") return <StatusMessage>Loading the members...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the members" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) return <p>Nobody belongs to the tenant yet.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Members of the tenant</caption>
          <thead>
            <tr>
              <th scope="col">User id</th>
              <th scope="col">Role</th>
              <th scope="col">Joined</th>
              <th scope="col">New role</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((member) => (
              <MemberRow
                key={member.userId}
                tenantId={tenantId}
                member={member}
                isSelf={member.userId === selfId}
                onlyAdmin={onlyAdmin && member.userId === selfId}
                locked={locked}
                onChanged={(changed) => {
                  list.replaceItem((item) => item.userId === changed.userId, { ...member, role: changed.role });
                  recheckAdmins();
                }}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more members" />
    </>
  );
}
