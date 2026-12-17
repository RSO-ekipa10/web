import { useState } from "react";
import type { FormEvent } from "react";
import { AUDIT_TEXT_MAX, AUDIT_TYPES_MAX, NO_FILTERS } from "../../api/audit";
import type { AuditFilters } from "../../api/audit";
import { Field } from "../../components/Field";
import { localFieldMoment } from "../../lib/local-time";

/** The fields as typed. */
export interface FilterValues {
  types: string;
  from: string;
  to: string;
  correlationId: string;
  actor: string;
  subject: string;
}

const EMPTY: FilterValues = { types: "", from: "", to: "", correlationId: "", actor: "", subject: "" };

type FilterErrors = Partial<Record<"types" | "from" | "to", string>>;

const NO_MOMENT = "Pick a date and a time, or leave the field empty.";
// The field counts in minutes, so an end of 14:05 takes that whole minute.
const REST_OF_MINUTE = 59_999;

/** The event types of the field's text: separated by commas or spaces, each one once. */
export function typesOf(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

const idOf = (text: string): string | null => text.trim() || null;

/** The filters when every field holds, else the words for each field that does not. */
export function readFilters(values: FilterValues): { filters: AuditFilters | null; errors: FilterErrors } {
  const errors: FilterErrors = {};
  const types = typesOf(values.types);
  if (types.length > AUDIT_TYPES_MAX) errors.types = `Name at most ${AUDIT_TYPES_MAX} event types.`;
  else if (types.some((type) => type.length > AUDIT_TEXT_MAX)) errors.types = `An event type has at most ${AUDIT_TEXT_MAX} characters.`;
  const from = localFieldMoment(values.from);
  const to = localFieldMoment(values.to);
  if (values.from !== "" && from === null) errors.from = NO_MOMENT;
  if (values.to !== "" && to === null) errors.to = NO_MOMENT;
  else if (from !== null && to !== null && to < from) errors.to = "Pick an end that is not before the start.";
  if (Object.keys(errors).length > 0) return { filters: null, errors };
  return {
    filters: {
      types,
      from: from?.toISOString() ?? null,
      to: to === null ? null : new Date(to.getTime() + REST_OF_MINUTE).toISOString(),
      correlationId: idOf(values.correlationId),
      actor: idOf(values.actor),
      subject: idOf(values.subject),
    },
    errors,
  };
}

/**
 * Narrows the log: what is filled in applies together, and nothing is asked before Apply. Audit compares types and ids
 * whole, so they are best copied from the list.
 */
export function AuditFilterForm({ onApply }: { onApply: (filters: AuditFilters) => void }) {
  const [values, setValues] = useState<FilterValues>(EMPTY);
  const [errors, setErrors] = useState<FilterErrors>({});

  const set = (name: keyof FilterValues) => (value: string) => setValues((previous) => ({ ...previous, [name]: value }));

  function apply(event: FormEvent) {
    event.preventDefault();
    const read = readFilters(values);
    setErrors(read.errors);
    if (read.filters) onApply(read.filters);
  }

  function clear() {
    setValues(EMPTY);
    setErrors({});
    onApply(NO_FILTERS);
  }

  const idField = (name: "correlationId" | "actor" | "subject", id: string, label: string, hint: string) => (
    <Field id={id} label={label} hint={hint}>
      {(control) => (
        <input {...control} type="text" maxLength={AUDIT_TEXT_MAX} autoComplete="off" spellCheck={false} value={values[name]} onChange={(event) => set(name)(event.target.value)} />
      )}
    </Field>
  );

  return (
    <form className="card audit-filter" noValidate aria-labelledby="audit-filter-heading" onSubmit={apply}>
      <h2 id="audit-filter-heading">Filter</h2>
      <Field id="audit-types" label="Event types" hint="Whole types, separated by commas, such as si.chance.markets.MarketOpened.v1; an entry of any of them matches." error={errors.types}>
        {(control) => <input {...control} type="text" autoComplete="off" spellCheck={false} value={values.types} onChange={(event) => set("types")(event.target.value)} />}
      </Field>
      <div className="filter-grid">
        <Field id="audit-from" label="From" hint="In your own time zone." error={errors.from}>
          {(control) => <input {...control} type="datetime-local" value={values.from} onChange={(event) => set("from")(event.target.value)} />}
        </Field>
        <Field id="audit-to" label="To" hint="Up to the end of this minute." error={errors.to}>
          {(control) => <input {...control} type="datetime-local" value={values.to} onChange={(event) => set("to")(event.target.value)} />}
        </Field>
        {idField("subject", "audit-subject", "Subject", "The id of a market, deposit, withdrawal, user or the organization.")}
        {idField("actor", "audit-actor", "Actor", "The id of the user who caused the events.")}
        {idField("correlationId", "audit-correlation", "Correlation id", "Everything one action set off, across the services.")}
      </div>
      <div className="actions">
        <button type="submit" className="button">
          Apply
        </button>
        <button type="button" className="button button-quiet" onClick={clear}>
          Clear
        </button>
      </div>
    </form>
  );
}
