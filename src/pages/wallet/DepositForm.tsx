import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { createDeposit, rememberDeposit } from "../../api/payments";
import type { Deposit } from "../../api/payments";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { useConfig } from "../../config/ConfigContext";
import { describeWait } from "../../lib/format";
import { goToExternal, isSafeCheckoutUrl } from "../../lib/navigation";
import { useIdempotencyKey } from "../../lib/use-idempotency-key";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { AMOUNT_RULE, AmountField, parseAmount } from "./AmountField";
import { TooManyDeposits } from "./TooManyDeposits";

type Phase = "idle" | "sending" | "leaving";

/**
 * Buys credits: POST /v1/deposits answers with the provider's payment page, and the browser goes there with the deposit
 * id kept in the tab. The provider sends the buyer back to the return paths, which wait for the webhook's result.
 */
export function DepositForm() {
  const api = useApi();
  const config = useConfig();
  const navigate = useNavigate();
  const keys = useIdempotencyKey("deposit");
  // Payments itself still takes a deposit then (ADR-066); a suspension leaves members reading and withdrawing only.
  const suspended = useCurrentSuspended();
  const [amountText, setAmountText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; outcomeUnknown: boolean } | null>(null);

  // Back from the payment page may bring this page out of the back-forward cache, frozen in "leaving".
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setPhase("idle");
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setFailure(null);
    const amount = parseAmount(amountText);
    setFieldError(amount === null ? AMOUNT_RULE : null);
    if (amount === null) return;

    setPhase("sending");
    let deposit: Deposit;
    try {
      deposit = (await createDeposit(api, amount, keys.keyFor(`deposit:${amount}`))).data;
    } catch (error) {
      setFailure({ error, outcomeUnknown: keys.done(error) });
      setPhase("idle");
      return;
    }
    rememberDeposit(deposit.id);

    if (deposit.status !== "pending") {
      // This key's deposit already ended; the return page tells how.
      keys.done();
      void navigate(config.depositSuccessPath);
      return;
    }
    if (deposit.checkoutUrl === null) {
      // No payment page from the provider yet. The key stays, so pressing again finishes this same deposit.
      setNotice("The payment page is not ready yet. Press the button again in a moment; you will not be charged twice.");
      setPhase("idle");
      return;
    }
    keys.done();
    if (!isSafeCheckoutUrl(deposit.checkoutUrl)) {
      setNotice("The payment page has an address the app does not open. Try again later.");
      setPhase("idle");
      return;
    }
    setPhase("leaving");
    goToExternal(deposit.checkoutUrl);
  }

  const busy = phase !== "idle";
  const refusal = failure?.error instanceof ApiError ? failure.error.code : null;
  const paused = refusal === "deposits_paused";
  const tooMany = refusal === "too_many_open_deposits";
  const dayUsedUp = refusal === "too_many_deposits";
  // payments has stored it by then: it waits for the provider and takes one of the user's open places.
  const waiting = failure?.error instanceof ApiError && refusal === "provider_unavailable" ? failure.error : null;
  const soon = waiting?.retryAfterSeconds == null ? "in a moment" : `in ${describeWait(waiting.retryAfterSeconds)}`;
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  return (
    <form className="card" noValidate aria-labelledby="deposit-heading" aria-busy={busy} onSubmit={(event) => void submit(event)}>
      <h2 id="deposit-heading">Deposit</h2>
      <p>You pay on the payment provider&apos;s page and come back here afterwards.</p>
      <AmountField id="deposit-amount" label="Credits to deposit" value={amountText} error={fieldError} disabled={busy || suspended} onChange={changeAmount} />
      <button type="submit" className="button" disabled={busy || suspended}>
        Go to payment
      </button>
      {suspended ? <p className="hint">No deposits while the organization is suspended.</p> : null}
      {phase === "sending" ? <StatusMessage>Preparing the payment...</StatusMessage> : null}
      {phase === "leaving" ? <StatusMessage>Opening the payment page...</StatusMessage> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {failure?.outcomeUnknown ? (
        <ProblemDisplay
          error={failure.error}
          heading="It is not known yet whether the deposit was started"
          advice="You were not charged: you pay only on the payment page. Press the button again with the same amount, and the same deposit goes on."
        />
      ) : waiting ? (
        <ProblemDisplay
          error={waiting}
          heading="The deposit waits for the payment provider"
          showTitle={false}
          advice={`You were not charged. Press the button again ${soon} with the same amount, and the same deposit goes on; another amount would start another one.`}
        />
      ) : failure ? (
        <ProblemDisplay error={failure.error} heading="The deposit was not started" showTitle={!paused && !tooMany && !dayUsedUp} />
      ) : null}
      {paused ? <p>You were not charged. Deposits you have already started go on.</p> : null}
      {tooMany ? <TooManyDeposits /> : null}
    </form>
  );
}
