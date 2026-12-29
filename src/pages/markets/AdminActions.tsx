import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { closeMarket, openMarket, resolveMarket } from "../../api/markets";
import type { Market, MarketStatus, Outcome } from "../../api/markets";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { focusLost } from "../../lib/focus";
import { formatCredits } from "../../lib/format";
import { useLostTries } from "../../lib/lost-tries";
import type { ChangeFailure } from "../../lib/lost-tries";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { MARKET_STATUS_LABELS, openedTooLate, tradingEnded } from "./wording";

type Action = { kind: "open" } | { kind: "close" } | { kind: "resolve"; outcome: Outcome };

const OUTCOMES: readonly Outcome[] = ["YES", "NO", "INVALID"];

const DONE_WORDS: Record<Action["kind"], string> = { open: "opened", close: "closed", resolve: "resolved" };

function question(action: Action, market: Market): string {
  switch (action.kind) {
    case "open":
      return `Opening takes ${formatCredits(market.fundingAmount)} from your balance to fund the market, and the members can trade at once.`;
    case "close":
      return "Nobody can trade after closing. Resolve the market once the answer is known.";
    case "resolve":
      // Trading's rule (ADR-060): the net payment comes back, in proportion when earlier sales left the market with less.
      if (action.outcome === "INVALID") {
        return "This cancels the market, for a question that cannot be answered. No share pays anything: each trader gets back what they paid for shares, less what they got for those they sold, and what is left goes to the market's creator. If sales at a profit have left too little for that, every refund is cut by the same share.";
      }
      return `Every ${action.outcome} share pays one credit, the other side gets nothing, and what is left of the funding comes back to the market's creator.`;
  }
}

const confirmLabel = (action: Action): string => (action.kind === "open" ? "Open it" : action.kind === "close" ? "Close it" : `Resolve as ${action.outcome}`);

const OUTCOME_BUTTONS: Readonly<Record<Outcome, string>> = { YES: "button button-yes", NO: "button button-no", INVALID: "button button-quiet" };

/** Names the button that asks, so the focus can go back to it. */
const keyOf = (action: Action): string => (action.kind === "resolve" ? `resolve-${action.outcome}` : action.kind);

/** What the admin can do about a refusal; the problem display gives the service's own words. */
function adviceFor(action: Action, error: unknown) {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "insufficient_credits":
      return (
        <>
          Your balance cannot fund this market, so it is a draft again. <Link to="/wallet">Deposit credits</Link>, then open it.
        </>
      );
    case "funding_rejected":
      return "Trading refused the funding and took nothing; the market is a draft again.";
    case "validation_failed":
      // The close time came while the page was open; the problem names the field.
      return action.kind === "open" ? "Nothing was taken from your balance." : null;
    case "invalid_state":
      return "The market changed meanwhile; the page now shows where it stands.";
    case "tenant_suspended":
      return "Your organization is suspended: its markets can be read but not changed until the platform operator reactivates it.";
    case "forbidden":
      return (
        <>
          {action.kind === "open" ? "Only the tenant admin who made the draft can open it" : `Any tenant admin of the organization can ${action.kind} a market, and nobody else`}. If that
          is you, refresh your session on the <Link to="/profile">profile</Link> page and try again.
        </>
      );
    default:
      return null;
  }
}

interface AdminActionsProps {
  market: Market;
  /** The signed-in admin's subject: only the creator of a draft may open it. */
  userId: string;
  /** The market as the service answered an action. */
  onChange: (market: Market) => void;
  /** Read the market again: an answer said its state is not what the page shows. */
  onStale: () => void;
}

/**
 * A tenant admin takes a market through its life: open a draft (its creator's credits fund it; a 202 leaves it
 * "opening", which the page follows), close it, resolve it as YES, NO or INVALID. None of these can be taken back, so each asks
 * first.
 */
export function AdminActions({ market, userId, onChange, onStale }: AdminActionsProps) {
  const api = useApi();
  const { refreshUntilChanged } = useBalanceSignal();
  const [asking, setAsking] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  // The status is the one the action was sent for.
  // `moved`: a repeat after a lost answer found the market in another state, so the first try may well have done it.
  const [failure, setFailure] = useState<(ChangeFailure & { action: Action; status: MarketStatus; moved: boolean }) | null>(null);
  const lost = useRef<Action["kind"] | null>(null);
  const tries = useLostTries();
  // markets refuses every change of a suspended organization's markets.
  const suspended = useCurrentSuspended();
  const section = useRef<HTMLElement>(null);
  const askedFor = useRef<string | null>(null);

  // The question replaces the buttons, so the focus goes to its answer and, once it closes, back to the button that
  // asked; when that one is gone (the market moved on), to the heading rather than the start of the page.
  useEffect(() => {
    const box = section.current;
    if (box === null) return;
    if (asking) {
      askedFor.current = keyOf(asking);
      box.querySelector<HTMLButtonElement>(".confirm button")?.focus();
      return;
    }
    const key = askedFor.current;
    askedFor.current = null;
    if (key === null || !focusLost()) return;
    const trigger = box.querySelector<HTMLButtonElement>(`[data-action="${key}"]:not(:disabled)`);
    (trigger ?? box.querySelector<HTMLElement>("h2"))?.focus();
  }, [asking]);

  async function run(action: Action) {
    setBusy(true);
    setFailure(null);
    try {
      const next =
        action.kind === "open" ? await openMarket(api, market.id) : action.kind === "close" ? await closeMarket(api, market.id) : await resolveMarket(api, market.id, action.outcome);
      lost.current = null;
      tries.settled();
      setAsking(null);
      onChange(next);
      // Opening takes the funding; a resolution pays the winners and sends the creator what is left. Trading applies
      // both from the markets events, so the balance may move only a moment after this answer.
      if (action.kind !== "close") refreshUntilChanged();
    } catch (error) {
      setAsking(null);
      const moved = lost.current === action.kind && error instanceof ApiError && error.code === "invalid_state";
      const failed = tries.failed(action.kind, error);
      setFailure({ ...failed, action, status: market.status, moved });
      // A refusal for the state, a funding that fell back to draft, or an action that may have been done: show what the
      // service has.
      const { unknown } = failed;
      if (unknown) lost.current = action.kind;
      if (unknown || (error instanceof ApiError && (error.status === 409 || error.status === 502))) onStale();
      if (unknown && action.kind !== "close") refreshUntilChanged();
    } finally {
      setBusy(false);
    }
  }

  const ask = (action: Action) => {
    setFailure(null);
    setAsking(action);
  };

  let buttons = null;
  if (openedTooLate(market)) {
    buttons = (
      <p className="hint">
        The close time of this draft has passed, so it can no longer be opened. Make a new one on the <Link to="/markets">markets</Link> page.
      </p>
    );
  } else if (market.status === "draft") {
    buttons =
      market.createdBy === userId ? (
        <button type="button" className="button" data-action="open" disabled={suspended} onClick={() => ask({ kind: "open" })}>
          Open the market
        </button>
      ) : (
        <p className="hint">Only the tenant admin who made this draft can open it, because the funding comes from their credits.</p>
      );
  } else if (market.status === "opening") {
    buttons = <StatusMessage>Trading is taking the funding from the creator's balance. This page checks again by itself.</StatusMessage>;
  } else if (market.status === "open") {
    buttons = (
      <button type="button" className="button" data-action="close" disabled={suspended} onClick={() => ask({ kind: "close" })}>
        Close trading
      </button>
    );
  } else if (market.status === "closed") {
    buttons = (
      <>
        {OUTCOMES.map((outcome) => (
          <button key={outcome} type="button" className={OUTCOME_BUTTONS[outcome]} data-action={`resolve-${outcome}`} disabled={suspended} onClick={() => ask({ kind: "resolve", outcome })}>
            Resolve as {outcome}
          </button>
        ))}
      </>
    );
  }
  if (buttons === null && failure === null) return null;

  const overdue = tradingEnded(market);
  const acting = market.status === "open" || market.status === "closed" || (market.status === "draft" && market.createdBy === userId);
  const unknown = failure?.unknown === true;
  const advice = failure && !unknown && !failure.moved ? adviceFor(failure.action, failure.error) : null;
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    setAsking(null);
  };
  return (
    <section ref={section} className="card" aria-labelledby="admin-actions-heading" aria-busy={busy}>
      <h2 id="admin-actions-heading" tabIndex={-1}>
        Run the market
      </h2>
      {asking ? (
        <div role="group" aria-label="Confirm" className="confirm" onKeyDown={escape}>
          <p>{question(asking, market)}</p>
          <div className="actions">
            <button type="button" className={asking.kind === "resolve" && asking.outcome !== "INVALID" ? OUTCOME_BUTTONS[asking.outcome] : "button"} disabled={busy || suspended} onClick={() => void run(asking)}>
              {confirmLabel(asking)}
            </button>
            <button type="button" className="button button-quiet" disabled={busy} onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {overdue ? <p className="hint">The close time has passed, so nobody can trade any more. The market closes by itself in a moment, or close it now; then resolve it.</p> : null}
          {suspended && acting ? <p className="hint">No changes to the market while the organization is suspended.</p> : null}
          <div className="actions">{buttons}</div>
        </>
      )}
      {busy ? <StatusMessage>Sending...</StatusMessage> : null}
      {failure && unknown && market.status !== failure.status ? (
        <p role="status">The answer was lost, but the market has moved on: its status is now {MARKET_STATUS_LABELS[market.status]}.</p>
      ) : failure?.moved ? (
        <ProblemDisplay
          error={failure.error}
          heading="The market has changed meanwhile"
          advice="The first try may have gone through after all. The page now shows where the market stands."
        />
      ) : failure ? (
        <ProblemDisplay
          error={failure.error}
          heading={unknown ? `It is not known yet whether the market was ${DONE_WORDS[failure.action.kind]}` : `The market was not ${DONE_WORDS[failure.action.kind]}`}
          advice={unknown ? "The page reads the market again and shows where it stands. If nothing has changed, you can safely do the same again: it is never carried out twice." : undefined}
        />
      ) : null}
      {advice ? <p>{advice}</p> : null}
    </section>
  );
}
