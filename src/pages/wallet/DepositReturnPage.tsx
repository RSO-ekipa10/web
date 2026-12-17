import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { getDeposit, isFinalDeposit, recallDeposit } from "../../api/payments";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { formatAmount } from "../../lib/format";
import { usePolling } from "../../lib/use-polling";
import { depositFailureText } from "./wording";

export const DEPOSIT_POLL_MS = 2000;
export const DEPOSIT_POLL_MAX = 60;

/**
 * The provider's way back to the app, one page for the success path and one for the cancel path. The webhook settles
 * the deposit a little after the payment, so the page reads it until it succeeded or failed.
 */
export function DepositReturnPage({ variant }: { variant: "success" | "cancelled" }) {
  const heading = variant === "success" ? "Deposit" : "Deposit cancelled";
  const [depositId] = useState(recallDeposit);

  if (depositId === null) {
    return (
      <section>
        <h1>{heading}</h1>
        <p role="status">This tab does not know which deposit you are returning from; perhaps the payment was started in another tab or browser.</p>
        <p>
          <Link to="/wallet">Open your wallet</Link>
        </p>
      </section>
    );
  }
  return <DepositOutcome heading={heading} variant={variant} depositId={depositId} />;
}

function DepositOutcome({ heading, variant, depositId }: { heading: string; variant: "success" | "cancelled"; depositId: string }) {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => getDeposit(api, depositId, signal), [api, depositId]);
  const poll = usePolling({ load, isDone: isFinalDeposit, intervalMs: DEPOSIT_POLL_MS, maxAttempts: DEPOSIT_POLL_MAX });
  const deposit = poll.data;
  // Busy only while the page still waits with nothing but "processing" to show.
  const waiting = !poll.done && !poll.timedOut && !poll.error;
  const succeeded = deposit?.status === "succeeded";
  const { refreshUntilChanged } = useBalanceSignal();

  // Trading credits the deposit from the payments event, often a moment after payments says it succeeded.
  useEffect(() => {
    if (succeeded) refreshUntilChanged();
  }, [succeeded, refreshUntilChanged]);

  return (
    <section aria-busy={waiting}>
      <h1>{heading}</h1>
      {succeeded ? (
        <p role="status" className="success">
          Deposit complete: {formatAmount(deposit.amount)} added to your balance.
        </p>
      ) : null}
      {deposit?.status === "failed" ? (
        <div role="status">
          <p className="problem-title">The deposit did not go through.</p>
          <p>{depositFailureText(deposit.failureReason)}</p>
        </div>
      ) : null}
      {waiting ? (
        <StatusMessage>
          {variant === "success" ? "Your payment is being confirmed. This usually takes a few seconds." : "You left the payment page. Checking whether a payment was made anyway..."}
        </StatusMessage>
      ) : null}
      {poll.error ? <ProblemDisplay error={poll.error} heading="Could not read the deposit" /> : null}
      {poll.timedOut ? (
        <>
          <p role="status">The provider has not confirmed the payment yet. If you paid, the credits arrive once it does.</p>
          <button type="button" className="button button-quiet" onClick={poll.checkNow}>
            Check again
          </button>
        </>
      ) : null}
      <p>
        <Link to="/wallet">Back to the wallet</Link>
      </p>
    </section>
  );
}
