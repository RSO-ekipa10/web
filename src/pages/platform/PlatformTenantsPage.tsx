import { useCallback, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { listTenants } from "../../api/tenants";
import type { TenantListItem, TenantStatus } from "../../api/tenants";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { usePagedList } from "../../lib/use-paged-list";
import type { PagedList } from "../../lib/use-paged-list";
import { TenantRow } from "./TenantRow";

type Filter = TenantStatus | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
];

/**
 * Users create their own organizations; the platform admin watches them (creator, members, status) and suspends one
 * that misbehaves, or reactivates it. No tenant's trading data is shown here.
 */
export function PlatformTenantsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  return (
    <section>
      <h1>Tenants</h1>
      <p>Users create their own organizations. Suspend one that misbehaves: its members can still read and withdraw, nothing else.</p>
      <div className="inline-form">
        <label htmlFor="tenant-filter">Show</label>
        <select id="tenant-filter" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
          {FILTERS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {/* A new key starts the list over with the other filter. */}
      <TenantList key={filter} status={filter === "all" ? undefined : filter} />
    </section>
  );
}

function TenantList({ status }: { status: TenantStatus | undefined }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listTenants(api, cursor, signal, status), [api, status]);
  const list = usePagedList(fetchPage);
  return <TenantTable list={list} />;
}

function TenantTable({ list }: { list: PagedList<TenantListItem> }) {
  if (list.phase === "loading") return <StatusMessage>Loading the tenants...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the tenants" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) return <p>No tenant here.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Tenants, oldest first</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Slug</th>
              <th scope="col">Created by</th>
              <th scope="col">Members</th>
              <th scope="col">Created</th>
              <th scope="col">Status</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((tenant) => (
              <TenantRow key={tenant.id} tenant={tenant} onChanged={(changed) => list.replaceItem((item) => item.id === changed.id, { ...tenant, ...changed })} />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more tenants" />
    </>
  );
}
