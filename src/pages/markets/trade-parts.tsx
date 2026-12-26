import { Link } from "react-router";
import { ApiError } from "../../api/errors";
import type { Side } from "../../api/trading";
import { ProblemDisplay } from "../../components/ProblemDisplay";

// What buying and selling have in common.

const SIDES: readonly Side[] = ["YES", "NO"];

export const isMarketNotOpen = (error: unknown): boolean => error instanceof ApiError && error.code === "market_not_open";

/** A member a refusal with `code` adds to its problem, such as the most the offers take; null when it does not say. */
export function amountOf(error: unknown, code: string, member: string): number | null {
  if (!(error instanceof ApiError) || error.code !== code) return null;
  const value = error.extensions[member];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** A request whose answer was lost, kept as it was sent: only the very same one goes under the same key. */
export interface OpenTrade<R> {
  signature: string;
  request: R;
  /** How the answer was lost; null when an earlier visit to the page sent it. */
  error: unknown;
}

type TradeKind = "order" | "sale";

interface OpenTradeNoticeProps {
  /** What may have happened, e.g. "you bought YES for 30 credits". */
  what: string;
  kind: TradeKind;
  /** The limit it was sent with, e.g. "at an average price of at most 0.6189". */
  limit: string;
  error: unknown;
  disabled: boolean;
  onRepeat: () => void;
  onForget: () => void;
}

/** Says that nobody knows yet how an order or a sale ended, and sends the same one again or drops it. */
export function OpenTradeNotice({ what, kind, limit, error, disabled, onRepeat, onForget }: OpenTradeNoticeProps) {
  return (
    <>
      <ProblemDisplay
        error={error}
        heading={`It is not known yet whether ${what}`}
        advice={
          <>
            {error === null ? "It was sent earlier from this tab, and its answer is not known here. " : ""}
            Send the same {kind} again to find out. That is safe: it is never carried out twice. If the first try did not go through, this one may, but only {limit}. This
            tab may keep the {kind} for a day at most, so look at{" "}
            <Link to="/portfolio">your portfolio</Link> before you {kind === "order" ? "buy" : "sell"} again.
          </>
        }
      />
      <div className="actions">
        <button type="button" className="button button-quiet" disabled={disabled} onClick={onRepeat}>
          Send the same {kind} again
        </button>
        <button type="button" className="button button-quiet" disabled={disabled} onClick={onForget}>
          Forget this {kind}
        </button>
      </div>
    </>
  );
}

/** In place of a repeat that would go under a new key, and so could be carried out a second time. */
export function LapsedTradeNotice({ kind }: { kind: TradeKind }) {
  return (
    <p role="status">
      Nothing was sent. The earlier {kind} has been answered meanwhile or is more than a day old, so it cannot be sent again safely. See in{" "}
      <Link to="/portfolio">your portfolio</Link> whether it went through.
    </p>
  );
}

/** Over a quote while the outcome of an earlier order or sale is open; `same` when buying or selling at it repeats that one. */
export function OpenTradeWarning({ kind, same }: { kind: TradeKind; same: boolean }) {
  if (same) return <p role="status">This is the same {kind} again, so it is never carried out twice.</p>;
  return (
    <p role="status">
      This is another {kind}. The earlier one may have gone through already. Your balance and <Link to="/portfolio">your portfolio</Link> show it.
    </p>
  );
}

interface SideChoiceProps {
  /** Of the radio group, unlike any other on the page. */
  name: string;
  value: Side;
  disabled: boolean;
  onChange: (side: Side) => void;
}

export function SideChoice({ name, value, disabled, onChange }: SideChoiceProps) {
  return (
    <fieldset className="side-choice">
      <legend>Side</legend>
      {SIDES.map((side) => (
        <label key={side} className={`side side-${side.toLowerCase()}`}>
          <input type="radio" name={name} value={side} checked={value === side} disabled={disabled} onChange={() => onChange(side)} /> {side}
        </label>
      ))}
    </fieldset>
  );
}
