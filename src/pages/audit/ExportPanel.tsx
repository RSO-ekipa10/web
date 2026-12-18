import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { narrows } from "../../api/audit";
import type { AuditFilters } from "../../api/audit";
import { exportAuditLog, fallbackFileName } from "../../api/auditExport";
import type { ExportFormat } from "../../api/auditExport";
import { ApiError } from "../../api/errors";
import { useAuth } from "../../auth/AuthContext";
import { Field } from "../../components/Field";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { saveFile } from "../../lib/download";
import { useFocusBack } from "../../lib/focus";
import { countEntries } from "./wording";

interface Saved {
  fileName: string;
  rows: number | null;
  truncated: boolean | null;
}

type Run = { kind: "idle" } | { kind: "running" } | { kind: "saved"; saved: Saved } | { kind: "failed"; error: unknown };

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "csv", label: "CSV, for a spreadsheet" },
  { value: "jsonl", label: "JSON Lines, every field as recorded" },
];

const NARROW = "Narrow the filter to a shorter time or fewer event types, and export again.";

/** What came of a saved file. It is called whole only when the function says so. */
function SavedNote({ saved: { fileName, rows, truncated } }: { saved: Saved }) {
  const name = <code>{fileName}</code>;
  if (truncated === false) {
    return (
      <p className="success" role="status">
        Saved {rows === null ? "the log" : countEntries(rows)} as {name}.
      </p>
    );
  }
  if (truncated) {
    return (
      <div className="notice-box" role="alert">
        <p>
          <strong>The file is not the whole log.</strong> {name} stops at {rows === null ? "the most one export takes" : `${countEntries(rows)}, the most one export takes`}, and holds the
          newest entries only. {NARROW}
        </p>
      </div>
    );
  }
  return (
    <div className="notice-box" role="alert">
      <p>
        <strong>Saved, but perhaps not the whole log.</strong> The browser was not allowed to read whether the export stopped at its limit, so {name} may hold the newest entries
        only. A narrower filter, a shorter time or fewer event types, makes a cut less likely.
      </p>
      <p className="hint">The function app has to expose its X-Export-Truncated header to this site (CORS).</p>
    </div>
  );
}

/**
 * The log as one file from the audit-export function: every entry the applied filter lets through, not only the pages
 * loaded below. The function gets the user's own token, as every call of the app does, and keeps nothing.
 */
export function ExportPanel({ url, filters }: { url: string; filters: AuditFilters }) {
  const api = useApi();
  const { user } = useAuth();
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const running = run.kind === "running";
  const button = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  useFocusBack(running, button);

  // Leaving the page drops an export still on its way, and nothing is saved.
  useEffect(() => () => pending.current?.abort(), []);

  async function start() {
    const controller = new AbortController();
    pending.current = controller;
    setRun({ kind: "running" });
    try {
      const result = await exportAuditLog(api, url, format, filters, controller.signal);
      if (controller.signal.aborted) return;
      const fileName = result.fileName ?? fallbackFileName(user?.tenantId ?? null, format, result.truncated);
      saveFile(result.file, fileName);
      setRun({ kind: "saved", saved: { fileName, rows: result.rows, truncated: result.truncated } });
    } catch (error) {
      if (!controller.signal.aborted) setRun({ kind: "failed", error });
    }
  }

  const tooLong = run.kind === "failed" && run.error instanceof ApiError && run.error.code === "export_deadline_exceeded";
  return (
    <section className="card" aria-labelledby="audit-export-heading" aria-busy={running}>
      <h2 id="audit-export-heading">Export</h2>
      <p>
        {narrows(filters) ? "Every entry that matches the applied filter" : "The whole log"}, newest first, in one file, not only the entries loaded below. A long log takes a while.
      </p>
      <Field id="audit-export-format" label="File format">
        {(control) => (
          <select {...control} value={format} disabled={running} onChange={(event) => setFormat(event.target.value as ExportFormat)}>
            {FORMATS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="actions">
        <button type="button" ref={button} className="button" disabled={running} onClick={() => void start()}>
          Export
        </button>
      </div>
      {running ? <StatusMessage>Preparing the file...</StatusMessage> : null}
      {run.kind === "saved" ? <SavedNote saved={run.saved} /> : null}
      {run.kind === "failed" ? <ProblemDisplay error={run.error} heading="The log could not be exported" /> : null}
      {tooLong ? <p className="hint">{NARROW}</p> : null}
    </section>
  );
}
