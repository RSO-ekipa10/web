import { useCallback, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { AMOUNT_MAX, createWithdrawal, isFinalWithdrawal } from "../../api/payments";
import type { Withdrawal } from "../../api/payments";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { useFocusBack } from "../../lib/focus";
import { formatCredits } from "../../lib/format";
import { useIdempotencyKey } from "../../lib/use-idempotency-key";
import { AMOUNT_RULE, AmountField, parseAmount } from "./AmountField";
import { WithdrawalProgress } from "./WithdrawalProgress";

/**
 * Refusals the service stores as a rejected withdrawal. Every repeat of that key and body gets the same refusal back,
 * so the next try needs a new key, although a 503 would otherwise keep it.
 */
const STORED_REFUSALS = new Set(["insufficient_credits", "trading_unavailable"]);

const isPaused = (error: unknown): boolean => error instanceof ApiError && error.code === "withdrawals_paused";
const isHourUsedUp = (error: unknown): boolean => error instanceof ApiError && error.code === "too_many_withdrawals";

function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "insufficient_credits") return "Your balance is too low for this amount. Nothing was taken from it.";
  if (isPaused(error)) return "Nothing was taken from your balance. Withdrawals you have already made go on.";
  if (error.code === "trading_unavailable") return "Trading cannot take the credits right now, so nothing was taken. Try again after the wait.";
  return null;
}

/** A withdrawal whose answer was lost. `error` says how; null when an earlier visit to the page sent it. */
interface OpenWithdrawal {
  amount: number;
  error: unknown;
}

const signatureOf = (amount: number): string => `withdraw:${amount}`;

/** The withdrawals of an earlier visit whose outcome is open, from what the tab's storage kept. */
function earlierWithdrawals(signatures: string[]): OpenWithdrawal[] {
  return signatures.flatMap((signature) => {
    const amount = Number(/^withdraw:([1-9]\d*)$/.exec(signature)?.[1]);
    return amount <= AMOUNT_MAX ? [{ amount, error: null }] : [];
  });
}

/**
 * Pays credits out: POST /v1/withdrawals answers 202 while under way (the page follows it), 200 when the same key already
 * ended, 409 for too few credits and 503 when trading is away. One at a time: each accepted press is a new withdrawal,
 * so the next waits until the page no longer follows the last, and every one made here stays listed.
 *
 * One whose answer was lost is listed too, also after a reload, until the same amount is sent again or the user drops it.
 * That repeat brings back the first withdrawal, and the page says so: it would look like a second one.
 */
export function WithdrawForm({ withdrawable = null }: { withdrawable?: number | null }) {
  const api = useApi();
  const { refresh } = useBalanceSignal();
  const keys = useIdempotencyKey("withdraw");
  const heading = useRef<HTMLHeadingElement>(null);
  const [amountText, setAmountText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** Of the last request, once it is known that nothing was withdrawn. */
  const [failure, setFailure] = useState<unknown>(null);
  const [open, setOpen] = useState<OpenWithdrawal[]>(() => earlierWithdrawals(keys.openSignatures()));
  // The key of the one to be sent again was gone.
  const [lapsed, setLapsed] = useState(false);
  /** This visit's withdrawals, newest first. */
  const [withdrawals, setWithdrawals] = useState<{ made: Withdrawal; repeated: boolean }[]>([]);
  const [underWay, setUnderWay] = useState<ReadonlySet<string>>(() => new Set());
  useFocusBack(sending, heading);

  const track = useCallback((id: string, going: boolean) => {
    setUnderWay((previous) => {
      if (previous.has(id) === going) return previous;
      const next = new Set(previous);
      if (going) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const isOpen = (amount: number) => open.some((other) => other.amount === amount);
  const without = (amount: number) => (all: OpenWithdrawal[]) => all.filter((other) => other.amount !== amount);

  function forget(amount: number) {
    keys.forget(signatureOf(amount));
    setOpen(without(amount));
    // The button that was pressed goes.
    heading.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || underWay.size > 0) return;
    const amount = parseAmount(amountText);
    // Checked here only when the balance is known; trading decides anyway (409 insufficient_credits). An open one may
    // have taken the credits already, so its repeat is never too much.
    const tooMuch = amount !== null && withdrawable !== null && amount > withdrawable && !isOpen(amount);
    setFieldError(amount === null ? AMOUNT_RULE : tooMuch ? `You can withdraw at most ${formatCredits(withdrawable)} now.` : null);
    setFailure(null);
    setLapsed(false);
    if (amount !== null && !tooMuch) await send(amount);
  }

  async function send(amount: number) {
    const repeated = isOpen(amount);
    setFailure(null);
    setLapsed(false);
    if (repeated && !keys.holds(signatureOf(amount))) {
      forget(amount);
      setLapsed(true);
      // The page says to look at the balance, which may be from before the first try took the credits.
      refresh();
      return;
    }
    setSending(true);
    try {
      const { data } = await createWithdrawal(api, amount, keys.keyFor(signatureOf(amount)));
      keys.done();
      setOpen(without(amount));
      // Blocked from this render on: the progress reports itself only after it has mounted.
      track(data.id, !isFinalWithdrawal(data));
      setWithdrawals((previous) => [{ made: data, repeated }, ...previous.filter((earlier) => earlier.made.id !== data.id)]);
      setAmountText((text) => (parseAmount(text) === amount ? "" : text));
    } catch (error) {
      const stored = error instanceof ApiError && error.code !== null && STORED_REFUSALS.has(error.code);
      const outcomeUnknown = keys.done(stored ? undefined : error);
      setOpen((all) => [...without(amount)(all), ...(outcomeUnknown ? [{ amount, error }] : [])]);
      if (!outcomeUnknown) setFailure(error);
      // Too few credits for what the page showed (another tab, a buy), or perhaps taken after all: show the balance as it is.
      if (outcomeUnknown || (error instanceof ApiError && error.code === "insufficient_credits")) refresh();
    } finally {
      setSending(false);
    }
  }

  const advice = adviceFor(failure);
  const waiting = !sending && underWay.size > 0;
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  return (
    <form className="card" noValidate aria-labelledby="withdraw-heading" aria-busy={sending} onSubmit={(event) => void submit(event)}>
      <h2 id="withdraw-heading" ref={heading} tabIndex={-1}>Withdraw</h2>
      <p>The credits leave your balance first and are then paid out; a payout that fails puts them back.</p>
      <AmountField id="withdraw-amount" label="Credits to withdraw" value={amountText} error={fieldError} disabled={sending} onChange={changeAmount} />
      <button type="submit" className="button" disabled={sending || waiting}>
        Withdraw
      </button>
      {waiting ? <p className="hint">The next withdrawal can start once this one is done.</p> : null}
      {sending ? <StatusMessage>Sending the withdrawal...</StatusMessage> : null}
      {open.map(({ amount, error }) => (
        <OpenWithdrawalNotice key={amount} amount={amount} error={error} disabled={sending || waiting} onRepeat={() => void send(amount)} onForget={() => forget(amount)} />
      ))}
      {lapsed ? (
        <p role="status">
          Nothing was sent. The earlier withdrawal has been answered meanwhile or is more than a day old, so it cannot be sent again safely. Your balance shows
          whether the credits were taken.
        </p>
      ) : null}
      {failure ? <ProblemDisplay error={failure} heading="The withdrawal was not made" showTitle={!isPaused(failure) && !isHourUsedUp(failure)} /> : null}
      {advice ? <p>{advice}</p> : null}
      {withdrawals.map(({ made, repeated }) => (
        <WithdrawalProgress key={made.id} initial={made} repeated={repeated} onUnderWay={track} />
      ))}
    </form>
  );
}

interface OpenWithdrawalNoticeProps extends OpenWithdrawal {
  disabled: boolean;
  onRepeat: () => void;
  onForget: () => void;
}

/** Says that nobody knows yet whether a withdrawal was made, and sends the same one again or drops it. */
function OpenWithdrawalNotice({ amount, error, disabled, onRepeat, onForget }: OpenWithdrawalNoticeProps) {
  return (
    <>
      <ProblemDisplay
        error={error}
        heading={`It is not known yet whether your withdrawal of ${formatCredits(amount)} was made`}
        advice={`${error === null ? "It was sent earlier from this tab, and its answer is not known here. " : ""}Send it again to find out. That is safe: it is never paid out twice. If the first try did not go through, this one does. Another amount would be another withdrawal.`}
      />
      <div className="actions">
        <button type="button" className="button button-quiet" disabled={disabled} onClick={onRepeat}>
          Send the same withdrawal again
        </button>
        <button type="button" className="button button-quiet" disabled={disabled} onClick={onForget}>
          Forget this withdrawal
        </button>
      </div>
    </>
  );
}
