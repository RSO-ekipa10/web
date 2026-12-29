import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { reactivateTenant, SUSPEND_REASON_MAX, suspendTenant } from "../../api/tenants";
import type { Tenant, TenantListItem } from "../../api/tenants";
import { Field } from "../../components/Field";
import { ChangeProblem } from "../../components/ChangeProblem";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { focusLost } from "../../lib/focus";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";

type Step = { kind: "idle" } | { kind: "asking" } | { kind: "saving" } | { kind: "failed"; failure: ChangeFailure };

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
  const tries = useLostTries();
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const trimmed = reason.trim();
  const reasonError = trimmed.length === 0 || trimmed.length > SUSPEND_REASON_MAX ? `Say why, in 1 to ${SUSPEND_REASON_MAX} characters.` : null;
  const suspended = tenant.status === "suspended";
  const action = useRef<HTMLButtonElement>(null);
  const reasonInput = useRef<HTMLInputElement>(null);
  const shown = useRef(step.kind);

  // The form takes the focus when it opens. Cancel, Escape and the answer remove the control that had it, so it goes
  // back to the row's button instead of the start of the page.
  useEffect(() => {
    if (shown.current === step.kind) return;
    shown.current = step.kind;
    if (step.kind === "asking") reasonInput.current?.focus();
    else if (focusLost()) action.current?.focus();
  }, [step.kind]);

  async function run(work: () => Promise<Tenant>) {
    setStep({ kind: "saving" });
    try {
      onChanged(await work());
      tries.settled();
      setStep({ kind: "idle" });
      setReason("");
      setChecked(false);
    } catch (error) {
      setStep({ kind: "failed", failure: tries.failed(suspended ? "reactivate" : "suspend", error) });
    }
  }

  function confirm(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (reasonError) return;
    void run(() => suspendTenant(api, tenant.id, trimmed));
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    setStep({ kind: "idle" });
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
            <button type="button" ref={action} className="button button-quiet" disabled={step.kind === "saving"} onClick={() => void run(() => reactivateTenant(api, tenant.id))}>
              Reactivate <span className="sr-only">{tenant.name}</span>
            </button>
          ) : (
            <button type="button" ref={action} className="button button-quiet" disabled={step.kind === "saving"} onClick={() => setStep({ kind: "asking" })}>
              Suspend <span className="sr-only">{tenant.name}</span>
            </button>
          )}
        </td>
      </tr>
      {step.kind === "idle" ? null : (
        <tr className="row-note">
          <td colSpan={5}>
            {step.kind === "asking" ? (
              <form noValidate className="inline-form" aria-label={`Suspend ${tenant.name}`} onSubmit={confirm} onKeyDown={escape}>
                <Field id={`reason-${tenant.id}`} label="Reason" hint="The tenant's members and the audit log see it." error={checked ? reasonError : null}>
                  {(control) => (
                    <input {...control} ref={reasonInput} type="text" maxLength={SUSPEND_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
                  )}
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
            {step.kind === "failed" ? <ChangeProblem failure={step.failure} refused="The status was not changed" done="the status was changed" again="Do it again to be sure. Doing it twice changes nothing." /> : null}
          </td>
        </tr>
      )}
    </>
  );
}
