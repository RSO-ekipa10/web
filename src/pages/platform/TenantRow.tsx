import { useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { reactivateTenant, SUSPEND_REASON_MAX, suspendTenant } from "../../api/tenants";
import type { Tenant, TenantListItem } from "../../api/tenants";
import { Field } from "../../components/Field";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";

type Step = { kind: "idle" } | { kind: "asking" } | { kind: "saving" } | { kind: "failed"; error: unknown };

/** The first characters of an id tell creators apart in a list; the whole id is in the title. */
const SHORT_ID = 8;

/**
 * A tenant of the platform admin's list; suspending asks for the reason first, reactivating happens at once. Five
 * columns, the slug under the name and the creator under the date, so that the status and the action stay in view
 * next to the menu at 1024 pixels.
 */
export function TenantRow({ tenant, onChanged }: { tenant: TenantListItem; onChanged: (changed: Tenant) => void }) {
  const api = useApi();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const trimmed = reason.trim();
  const reasonError = trimmed.length === 0 || trimmed.length > SUSPEND_REASON_MAX ? `Say why, in 1 to ${SUSPEND_REASON_MAX} characters.` : null;
  const suspended = tenant.status === "suspended";

  async function run(work: () => Promise<Tenant>) {
    setStep({ kind: "saving" });
    try {
      onChanged(await work());
      setStep({ kind: "idle" });
      setReason("");
      setChecked(false);
    } catch (error) {
      setStep({ kind: "failed", error });
    }
  }

  function confirm(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (reasonError) return;
    void run(() => suspendTenant(api, tenant.id, trimmed));
  }

  return (
    <>
      <tr>
        <th scope="row">
          {tenant.name}{" "}
          <span className="cell-note">
            <code>{tenant.slug}</code>
          </span>
        </th>
        <td data-label="Members">{tenant.memberCount}</td>
        <td data-label="Created">
          <Time value={tenant.createdAt} />{" "}
          <span className="cell-note">
            by <code title={tenant.createdBy}>{tenant.createdBy.slice(0, SHORT_ID)}</code>
          </span>
        </td>
        <td data-label="Status">
          <span className={suspended ? "pill pill-suspended" : "pill pill-active"}>
            {suspended ? `Suspended${tenant.suspendedReason ? ` (${tenant.suspendedReason})` : ""}` : "Active"}
          </span>
        </td>
        <td>
          {suspended ? (
            <button type="button" className="button button-quiet" disabled={step.kind === "saving"} onClick={() => void run(() => reactivateTenant(api, tenant.id))}>
              Reactivate <span className="sr-only">{tenant.name}</span>
            </button>
          ) : (
            <button type="button" className="button button-quiet" disabled={step.kind !== "idle" && step.kind !== "failed"} onClick={() => setStep({ kind: "asking" })}>
              Suspend <span className="sr-only">{tenant.name}</span>
            </button>
          )}
        </td>
      </tr>
      {step.kind === "idle" ? null : (
        <tr className="row-note">
          <td colSpan={5}>
            {step.kind === "asking" ? (
              <form noValidate className="inline-form" aria-label={`Suspend ${tenant.name}`} onSubmit={confirm}>
                <Field id={`reason-${tenant.id}`} label="Reason" hint="The tenant's members and the audit log see it." error={checked ? reasonError : null}>
                  {(control) => <input {...control} type="text" maxLength={SUSPEND_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />}
                </Field>
                <button type="submit" className="button">
                  Confirm the suspension
                </button>
                <button type="button" className="button button-quiet" onClick={() => setStep({ kind: "idle" })}>
                  Cancel
                </button>
              </form>
            ) : null}
            {step.kind === "saving" ? <StatusMessage>Saving...</StatusMessage> : null}
            {step.kind === "failed" ? <ProblemDisplay error={step.error} heading="The status was not changed" /> : null}
          </td>
        </tr>
      )}
    </>
  );
}
