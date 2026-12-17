import { useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { createWithdrawal } from "../../api/payments";
import type { Withdrawal } from "../../api/payments";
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

function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "insufficient_credits") return "Your balance is too low for this amount. Nothing was taken from it.";
  if (error.code === "trading_unavailable") return "Trading cannot take the credits right now, so nothing was taken. Try again after the wait.";
  return null;
}

/**
 * Pays credits out: POST /v1/withdrawals answers 202 while under way (the page follows it), 200 when the same key already
 * ended, 409 for too few credits and 503 when trading is away.
 */
export function WithdrawForm({ withdrawable = null }: { withdrawable?: number | null }) {
  const api = useApi();
  const keys = useIdempotencyKey("withdraw");
  const [amountText, setAmountText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const amount = parseAmount(amountText);
    // Checked here only when the balance is known; trading decides anyway (409 insufficient_credits).
    const tooMuch = amount !== null && withdrawable !== null && amount > withdrawable;
    setFieldError(amount === null ? AMOUNT_RULE : tooMuch ? `You can withdraw at most ${formatCredits(withdrawable)} now.` : null);
    if (amount === null || tooMuch) return;

    setWithdrawal(null);
    setSending(true);
    try {
      const { data } = await createWithdrawal(api, amount, keys.keyFor(`withdraw:${amount}`));
      keys.done();
      setWithdrawal(data);
    } catch (error) {
      const stored = error instanceof ApiError && error.code !== null && STORED_REFUSALS.has(error.code);
      keys.done(stored ? undefined : error);
      setFailure(error);
    } finally {
      setSending(false);
    }
  }

  const advice = adviceFor(failure);
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  return (
    <form className="card" noValidate aria-labelledby="withdraw-heading" aria-busy={sending} onSubmit={(event) => void submit(event)}>
      <h2 id="withdraw-heading">Withdraw</h2>
      <p>The credits leave your balance first and are then paid out; a payout that fails puts them back.</p>
      <AmountField id="withdraw-amount" label="Credits to withdraw" value={amountText} error={fieldError} disabled={sending} onChange={changeAmount} />
      <button type="submit" className="button" disabled={sending}>
        Withdraw
      </button>
      {sending ? <StatusMessage>Sending the withdrawal...</StatusMessage> : null}
      {failure ? <ProblemDisplay error={failure} heading="The withdrawal was not made" /> : null}
      {advice ? <p>{advice}</p> : null}
      {withdrawal ? <WithdrawalProgress key={withdrawal.id} initial={withdrawal} /> : null}
    </form>
  );
}
