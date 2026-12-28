import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { verifyAuditChain } from "../../api/audit";
import type { VerifyFrom, VerifyResult } from "../../api/audit";
import { ApiError } from "../../api/errors";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { useFocusBack } from "../../lib/focus";
import { countEntries } from "./wording";

/** How far a check has come: the entries read, all in order, and where the next piece starts. */
interface Reached {
  entries: number;
  next: VerifyFrom;
}

type Result = Pick<VerifyResult, "valid" | "entries" | "brokenAtSeq">;

type Check =
  | { kind: "idle" }
  | { kind: "running"; reached: Reached | null }
  | { kind: "stopped"; reached: Reached | null }
  | { kind: "failed"; reached: Reached | null; error: unknown }
  | { kind: "done"; result: Result };

const inOrder = ({ entries }: Reached): string => `The first ${countEntries(entries)} are in order`;

function Outcome({ result }: { result: Result }) {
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
 * where it first breaks. Only on request: the check reads the whole log. Audit reads a long one piece by piece; the page
 * asks for one after the other until the log ends or a piece is broken.
 */
export function VerifyPanel() {
  const api = useApi();
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const running = check.kind === "running";
  const button = useRef<HTMLButtonElement>(null);
  useFocusBack(running, button);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run(from: Reached | null) {
    const controller = new AbortController();
    request.current = controller;
    let reached = from;
    try {
      for (;;) {
        setCheck({ kind: "running", reached });
        const piece = await verifyAuditChain(api, reached?.next ?? null, controller.signal);
        if (controller.signal.aborted) return;
        const entries = (reached?.entries ?? 0) + piece.entries;
        if (!piece.valid || !piece.next) {
          setCheck({ kind: "done", result: { ...piece, entries } });
          return;
        }
        reached = { entries, next: piece.next };
      }
    } catch (error) {
      if (!controller.signal.aborted) setCheck({ kind: "failed", reached, error });
    }
  }

  function stop(reached: Reached | null) {
    request.current?.abort();
    setCheck({ kind: "stopped", reached });
  }

  const reached = check.kind === "stopped" || check.kind === "failed" ? check.reached : null;

  return (
    <section className="card" aria-labelledby="audit-check-heading" aria-busy={running}>
      <h2 id="audit-check-heading">Integrity</h2>
      <p>Every entry carries the hash of the one before it, so a changed or removed entry breaks the chain. The check reads the whole log again, which can take a moment.</p>
      <div className="actions">
        <button type="button" ref={button} className="button" disabled={running} onClick={() => void run(null)}>
          Check the log
        </button>
        {check.kind === "running" ? (
          <button type="button" className="button button-quiet" onClick={() => stop(check.reached)}>
            Stop
          </button>
        ) : null}
        {reached ? (
          <button type="button" className="button button-quiet" onClick={() => void run(reached)}>
            Go on
          </button>
        ) : null}
      </div>
      {check.kind === "running" ? <StatusMessage>{`Checking every entry...${check.reached ? ` ${inOrder(check.reached)}.` : ""}`}</StatusMessage> : null}
      {check.kind === "stopped" ? <p role="status">{`The check was stopped.${check.reached ? ` ${inOrder(check.reached)}; the rest was not read.` : ""}`}</p> : null}
      {check.kind === "done" ? <Outcome result={check.result} /> : null}
      {check.kind === "failed" ? <ProblemDisplay error={check.error} heading="The log could not be checked" /> : null}
      {check.kind === "failed" && check.reached ? <p>{`${inOrder(check.reached)}; the rest was not read.`}</p> : null}
      {check.kind === "failed" && !check.reached && check.error instanceof ApiError && check.error.code === "verify_busy" ? (
        <p className="hint">Audit runs one check of an organization at a time and only a few in all, and yours did not start.</p>
      ) : null}
      <p className="hint">Entries cut off at the end leave no trace in this check. To notice that, keep the newest entry&apos;s hash from its details and look for it later.</p>
    </section>
  );
}
