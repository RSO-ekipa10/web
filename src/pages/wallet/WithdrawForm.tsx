import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { createWithdrawal, isFinalWithdrawal } from "../../api/payments";
import type { Withdrawal } from "../../api/payments";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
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

function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "insufficient_credits") return "Your balance is too low for this amount. Nothing was taken from it.";
  if (isPaused(error)) return "Nothing was taken from your balance. Withdrawals you have already made go on.";
  if (error.code === "trading_unavailable") return "Trading cannot take the credits right now, so nothing was taken. Try again after the wait.";
  return null;
}

/**
 * Pays credits out: POST /v1/withdrawals answers 202 while under way (the page follows it), 200 when the same key already
 * ended, 409 for too few credits and 503 when trading is away. One at a time: each accepted press is a new withdrawal,
 * so the next waits until the page no longer follows the last, and every one made here stays listed.
 */
export function WithdrawForm({ withdrawable = null }: { withdrawable?: number | null }) {
  const api = useApi();
  const { refresh } = useBalanceSignal();
  const keys = useIdempotencyKey("withdraw");
  const [amountText, setAmountText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown; outcomeUnknown: boolean } | null>(null);
  /** This visit's withdrawals, newest first. */
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [underWay, setUnderWay] = useState<ReadonlySet<string>>(() => new Set());

  const track = useCallback((id: string, going: boolean) => {
    setUnderWay((previous) => {
      if (previous.has(id) === going) return previous;
      const next = new Set(previous);
      if (going) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || underWay.size > 0) return;
    setFailure(null);
    const amount = parseAmount(amountText);
    // Checked here only when the balance is known; trading decides anyway (409 insufficient_credits).
    const tooMuch = amount !== null && withdrawable !== null && amount > withdrawable;
    setFieldError(amount === null ? AMOUNT_RULE : tooMuch ? `You can withdraw at most ${formatCredits(withdrawable)} now.` : null);
    if (amount === null || tooMuch) return;

    setSending(true);
    try {
      const { data } = await createWithdrawal(api, amount, keys.keyFor(`withdraw:${amount}`));
      keys.done();
      // Blocked from this render on: the progress reports itself only after it has mounted.
      track(data.id, !isFinalWithdrawal(data));
      setWithdrawals((previous) => [data, ...previous.filter((earlier) => earlier.id !== data.id)]);
      setAmountText("");
    } catch (error) {
      const stored = error instanceof ApiError && error.code !== null && STORED_REFUSALS.has(error.code);
      const outcomeUnknown = keys.done(stored ? undefined : error);
      setFailure({ error, outcomeUnknown });
      // Too few credits for what the page showed (another tab, a buy), or perhaps taken after all: show the balance as it is.
      if (outcomeUnknown || (error instanceof ApiError && error.code === "insufficient_credits")) refresh();
    } finally {
      setSending(false);
    }
  }

  const advice = failure && !failure.outcomeUnknown ? adviceFor(failure.error) : null;
  const waiting = !sending && underWay.size > 0;
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  return (
    <form className="card" noValidate aria-labelledby="withdraw-heading" aria-busy={sending} onSubmit={(event) => void submit(event)}>
      <h2 id="withdraw-heading">Withdraw</h2>
      <p>The credits leave your balance first and are then paid out; a payout that fails puts them back.</p>
      <AmountField id="withdraw-amount" label="Credits to withdraw" value={amountText} error={fieldError} disabled={sending} onChange={changeAmount} />
      <button type="submit" className="button" disabled={sending || waiting}>
        Withdraw
      </button>
      {waiting ? <p className="hint">The next withdrawal can start once this one is done.</p> : null}
      {sending ? <StatusMessage>Sending the withdrawal...</StatusMessage> : null}
      {failure?.outcomeUnknown ? (
        <ProblemDisplay
          error={failure.error}
          heading="It is not known yet whether the withdrawal was made"
          advice="Send the same amount again to find out. That is safe: it is never paid out twice. Another amount would be another withdrawal."
        />
      ) : failure ? (
        <ProblemDisplay error={failure.error} heading="The withdrawal was not made" showTitle={!isPaused(failure.error)} />
      ) : null}
      {advice ? <p>{advice}</p> : null}
      {withdrawals.map((made) => (
        <WithdrawalProgress key={made.id} initial={made} onUnderWay={track} />
      ))}
    </form>
  );
}
