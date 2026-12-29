import { useEffect, useRef, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { LINK_TYPE_LABELS, revokeShareLink } from "../../api/markets";
import type { ShareLink } from "../../api/markets";
import { ChangeProblem } from "../../components/ChangeProblem";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { focusLost } from "../../lib/focus";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";
import type { PagedList } from "../../lib/use-paged-list";

const STATUS: Record<ShareLink["status"], { label: string; pill: string }> = {
  active: { label: "Active", pill: "pill-active" },
  expired: { label: "Expired", pill: "pill-ended" },
  revoked: { label: "Revoked", pill: "pill-closed" },
};

/** More addresses than this fold away, so one link does not fill the screen. */
const ADDRESSES_SHOWN = 3;

function Addresses({ emails }: { emails: string[] }) {
  if (emails.length === 0) return null;
  const all = <span className="cell-note">{emails.join(", ")}</span>;
  if (emails.length <= ADDRESSES_SHOWN) return all;
  return (
    <details>
      <summary>{emails.length} addresses</summary>
      {all}
    </details>
  );
}

interface ShareLinkListProps {
  marketId: string;
  userId: string;
  list: PagedList<ShareLink>;
}

/** The links made so far, newest first, each to revoke. markets keeps only hashes of the tokens, so none is shown again. */
export function ShareLinkList({ marketId, userId, list }: ShareLinkListProps) {
  if (list.phase === "loading") return <StatusMessage>Loading the links...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the links" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) return <p>No links yet.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Share links of the market</caption>
          <thead>
            <tr>
              <th scope="col">For</th>
              <th scope="col">Made</th>
              <th scope="col">Ends</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Revoke</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((link) => (
              <LinkRow
                key={link.id}
                marketId={marketId}
                link={link}
                isOwn={link.createdBy === userId}
                onRevoked={() => list.replaceItem((item) => item.id === link.id, { ...link, status: "revoked", revokedAt: new Date().toISOString() })}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="more links" />
    </>
  );
}

interface LinkRowProps {
  marketId: string;
  link: ShareLink;
  isOwn: boolean;
  onRevoked: () => void;
}

type Step = { kind: "idle" } | { kind: "asking" } | { kind: "revoking" } | { kind: "failed"; failure: ChangeFailure };

function LinkRow({ marketId, link, isOwn, onRevoked }: LinkRowProps) {
  const api = useApi();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const tries = useLostTries();
  const row = useRef<HTMLTableRowElement>(null);
  const revoke = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const before = useRef(step.kind);

  // The question takes the focus. Once it is gone the button that asked has it again, or the row when the link ended.
  useEffect(() => {
    const was = before.current;
    before.current = step.kind;
    if (step.kind === "asking") confirm.current?.focus();
    else if (was !== step.kind && step.kind !== "revoking" && focusLost()) (revoke.current ?? row.current)?.focus();
  }, [step.kind]);

  async function run() {
    setStep({ kind: "revoking" });
    try {
      await revokeShareLink(api, marketId, link.id);
      onRevoked();
      setStep({ kind: "idle" });
    } catch (error) {
      setStep({ kind: "failed", failure: tries.failed("revoke", error) });
    }
  }

  const { label, pill } = STATUS[link.status];
  const asking = step.kind === "asking" || step.kind === "revoking";
  return (
    <>
      <tr ref={row} tabIndex={-1}>
        <td data-label="For">
          {LINK_TYPE_LABELS[link.type]}
          <Addresses emails={link.emails} />
        </td>
        <td data-label="Made">
          <Time value={link.createdAt} />
          <span className="cell-note">{isOwn ? "by you" : "by another member"}</span>
        </td>
        <td data-label="Ends">{link.expiresAt ? <Time value={link.expiresAt} /> : "When revoked"}</td>
        <td data-label="Status">
          <span className={`pill ${pill}`}>{label}</span>
        </td>
        <td>
          {link.status === "active" && !asking ? (
            <button type="button" ref={revoke} className="button button-quiet" onClick={() => setStep({ kind: "asking" })}>
              Revoke
            </button>
          ) : null}
        </td>
      </tr>
      {asking || step.kind === "failed" ? (
        <tr className="row-note">
          <td colSpan={5}>
            {asking ? (
              <div role="group" aria-label="Confirm" className="confirm">
                <p>The link stops working at once, also for those who already have it. Whoever joined with it stays a member.</p>
                <div className="actions">
                  <button type="button" ref={confirm} className="button" disabled={step.kind === "revoking"} onClick={() => void run()}>
                    Revoke the link
                  </button>
                  <button type="button" className="button button-quiet" disabled={step.kind === "revoking"} onClick={() => setStep({ kind: "idle" })}>
                    Keep it
                  </button>
                </div>
              </div>
            ) : null}
            {step.kind === "revoking" ? <StatusMessage>Revoking the link...</StatusMessage> : null}
            {step.kind === "failed" ? <ChangeProblem failure={step.failure} refused="The link was not revoked" done="the link was revoked" again="Revoke it again to be sure. Doing it twice changes nothing." /> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
