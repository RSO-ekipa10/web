import { useCallback } from "react";
import { useApi } from "../../api/ApiContext";
import { listMembers } from "../../api/tenants";
import { useAuth } from "../../auth/AuthContext";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { usePagedList } from "../../lib/use-paged-list";
import { MemberRow } from "./MemberRow";

/** A tenant admin sees who belongs to the tenant and changes roles. The service knows user ids only, no names. */
export function MembersPage() {
  const { user } = useAuth();
  return (
    <section>
      <h1>Members</h1>
      <p>Pick a new role and save it. The service refuses to demote the last tenant admin.</p>
      {user?.tenantId ? <MemberTable tenantId={user.tenantId} selfId={user.id} /> : null}
    </section>
  );
}

function MemberTable({ tenantId, selfId }: { tenantId: string; selfId: string }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listMembers(api, tenantId, cursor, signal), [api, tenantId]);
  const list = usePagedList(fetchPage);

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
                onChanged={(changed) => list.replaceItem((item) => item.userId === changed.userId, { ...member, role: changed.role })}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more members" />
    </>
  );
}
