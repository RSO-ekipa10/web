import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { verifyAuditChain } from "../../api/audit";
import type { VerifyResult } from "../../api/audit";
import { ApiError } from "../../api/errors";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { focusLost } from "../../lib/focus";
import { countEntries } from "./wording";

type Check = { kind: "idle" } | { kind: "running" } | { kind: "done"; result: VerifyResult } | { kind: "failed"; error: unknown };

function Outcome({ result }: { result: VerifyResult }) {
  if (result.valid) {
    return (
      <p className="success" role="status">
        {result.entries === 0 ? "Nothing to check yet: the log has no entries." : `The log is intact: ${countEntries(result.entries)} checked, each chained to the one before.`}
      </p>
    );
  }
  // The first wrong entry: its own hash is off, it does not name the hash before it, or its number leaves a gap.
  return (
    <div className="problem" role="alert">
      <p className="problem-title">The log is broken</p>
      <p>
        {result.brokenAtSeq === null
          ? "An entry was changed or removed after it was written."
          : `The first entry that does not fit is number ${result.brokenAtSeq}: it was changed after it was written, or an entry before it was changed or removed. Do not rely on the log from there on.`}
      </p>
      <p>{`${countEntries(result.entries)} read.`}</p>
    </div>
  );
}

/**
 * Asks audit to recompute the hash chain of the organization's log (GET /v1/audit/verify) and says whether it holds, or
 * where it first breaks. Only on request: the check reads the whole log.
 */
export function VerifyPanel() {
  const api = useApi();
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const running = check.kind === "running";
  const button = useRef<HTMLButtonElement>(null);
  const before = useRef(check.kind);

  // The check disables the button, which loses the focus to the page; the answer gives it back.
  useEffect(() => {
    const was = before.current;
    before.current = check.kind;
    if (was === "running" && check.kind !== "running" && focusLost()) button.current?.focus();
  }, [check.kind]);

  async function run() {
    setCheck({ kind: "running" });
    try {
      setCheck({ kind: "done", result: await verifyAuditChain(api) });
    } catch (error) {
      setCheck({ kind: "failed", error });
    }
  }

  return (
    <section className="card" aria-labelledby="audit-check-heading" aria-busy={running}>
      <h2 id="audit-check-heading">Integrity</h2>
      <p>Every entry carries the hash of the one before it, so a changed or removed entry breaks the chain. The check reads the whole log again, which can take a moment.</p>
      <div className="actions">
        <button type="button" ref={button} className="button" disabled={running} onClick={() => void run()}>
          Check the log
        </button>
      </div>
      {running ? <StatusMessage>Checking every entry...</StatusMessage> : null}
      {check.kind === "done" ? <Outcome result={check.result} /> : null}
      {check.kind === "failed" ? <ProblemDisplay error={check.error} heading="The log could not be checked" /> : null}
      {check.kind === "failed" && check.error instanceof ApiError && check.error.code === "verify_busy" ? (
        <p className="hint">Audit runs only a few checks at a time, and yours did not start.</p>
      ) : null}
      <p className="hint">Entries cut off at the end leave no trace in this check. To notice that, keep the newest entry&apos;s hash from its details and look for it later.</p>
    </section>
  );
}
