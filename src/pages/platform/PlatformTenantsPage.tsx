import { useCallback, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { listTenants } from "../../api/tenants";
import type { CreateTenantResponse, Tenant } from "../../api/tenants";
import { ListFooter } from "../../components/ListFooter";
import { OneTimeCode } from "../../components/OneTimeCode";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { usePagedList } from "../../lib/use-paged-list";
import type { PagedList } from "../../lib/use-paged-list";
import { InviteDetails } from "../InviteDetails";
import { CreateTenantForm } from "./CreateTenantForm";

/** A platform admin creates tenants and sees all of them, oldest first. */
export function PlatformTenantsPage() {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listTenants(api, cursor, signal), [api]);
  const list = usePagedList(fetchPage);
  const [created, setCreated] = useState<CreateTenantResponse | null>(null);

  return (
    <section>
      <h1>Tenants</h1>
      <CreateTenantForm
        onCreated={(answer) => {
          setCreated(answer);
          list.reload();
        }}
      />
      {created ? (
        <OneTimeCode title={`Invite for the first admin of ${created.tenant.name}`} code={created.adminInvite.code} onDismiss={() => setCreated(null)}>
          <p>
            <strong>{created.tenant.name}</strong> (<code>{created.tenant.slug}</code>) exists now. Whoever enters this code becomes its tenant admin.
          </p>
          <InviteDetails invite={created.adminInvite} />
        </OneTimeCode>
      ) : null}
      <h2>All tenants</h2>
      <TenantTable list={list} />
    </section>
  );
}

function TenantTable({ list }: { list: PagedList<Tenant> }) {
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
  if (list.items.length === 0) return <p>No tenant exists yet.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">All tenants, oldest first</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Slug</th>
              <th scope="col">Status</th>
              <th scope="col">Created</th>
              <th scope="col">Id</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((tenant) => (
              <tr key={tenant.id}>
                <th scope="row">{tenant.name}</th>
                <td>
                  <code>{tenant.slug}</code>
                </td>
                <td>{tenant.status === "active" ? "Active" : "Suspended"}</td>
                <td>
                  <Time value={tenant.createdAt} />
                </td>
                <td>
                  <code>{tenant.id}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more tenants" />
    </>
  );
}
