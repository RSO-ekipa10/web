import type { ReactNode } from "react";

/** What a control needs to belong to its label, hint and error. */
export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

interface FieldProps {
  id: string;
  label: string;
  /** Help under the field, read out with it. */
  hint?: ReactNode;
  /** Why the value is not accepted, in words; announced when it appears. */
  error?: string | null;
  /** The input, select or textarea, which spreads the props it gets. */
  children: (control: FieldControlProps) => ReactNode;
}

/** A form row: a visible label tied to its control, with a hint and an error that screen readers read with the field. */
export function Field({ id, label, hint, error, children }: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint ? (
        <p id={hintId} className="hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
