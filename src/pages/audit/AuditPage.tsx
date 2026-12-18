import { useState } from "react";
import { NO_FILTERS } from "../../api/audit";
import type { AuditFilters } from "../../api/audit";
import { useAuth } from "../../auth/AuthContext";
import { useConfig } from "../../config/ConfigContext";
import { currentOrganization, useOrganizations } from "../../organizations/OrganizationsContext";
import { AuditFilterForm } from "./AuditFilterForm";
import { AuditList } from "./AuditList";
import { ExportPanel } from "./ExportPanel";
import { VerifyPanel } from "./VerifyPanel";

/**
 * A tenant admin reads what happened in the own organization: every business event the services published, each once,
 * has the chain of their hashes checked and, where config.json names the export function, takes the log away as a file.
 * Audit and the function take the tenant from the token, so nothing here names one.
 */
export function AuditPage() {
  const { user } = useAuth();
  const { auditExportUrl } = useConfig();
  const { organizations } = useOrganizations();
  // An admin of several organizations must see whose log this is.
  const organization = currentOrganization(organizations, user?.tenantId);
  // Every Apply starts a new list, the same filter included: asking again reads again.
  const [applied, setApplied] = useState<{ filters: AuditFilters; round: number }>({ filters: NO_FILTERS, round: 0 });
  return (
    <section>
      <h1>Audit log</h1>
      <p className="page-lede">
        {`Every event in ${organization?.name ?? "your organization"}, newest first. An entry is written once and never changed; people and markets appear by their ids.`}
      </p>
      <VerifyPanel />
      <AuditFilterForm onApply={(filters) => setApplied(({ round }) => ({ filters, round: round + 1 }))} />
      {auditExportUrl ? <ExportPanel url={auditExportUrl} filters={applied.filters} /> : null}
      <h2>Entries</h2>
      <AuditList key={applied.round} filters={applied.filters} />
    </section>
  );
}
