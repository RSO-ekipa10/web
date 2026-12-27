import { useCallback, useEffect } from "react";
import { useApi } from "../../api/ApiContext";
import { getWithdrawal, isFinalWithdrawal } from "../../api/payments";
import type { Withdrawal } from "../../api/payments";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { mayPass, usePolling } from "../../lib/use-polling";
import { withdrawalStatusText } from "./wording";

export const WITHDRAWAL_POLL_MS = 2000;
export const WITHDRAWAL_POLL_MAX = 60;

interface WithdrawalProgressProps {
  initial: Withdrawal;
  /** The answer to a repeat, so the service may have made it at the first try. */
  repeated?: boolean;
  /** Told whether the page still follows the withdrawal: false once it is final, or the reads gave up. */
  onUnderWay?: (id: string, underWay: boolean) => void;
}

/** Follows a withdrawal (GET /v1/withdrawals/{id}) until it is paid out, rejected or refunded. */
export function WithdrawalProgress({ initial, repeated = false, onUnderWay }: WithdrawalProgressProps) {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => getWithdrawal(api, initial.id, signal), [api, initial.id]);
  const poll = usePolling({ load, isDone: isFinalWithdrawal, intervalMs: WITHDRAWAL_POLL_MS, maxAttempts: WITHDRAWAL_POLL_MAX, enabled: !isFinalWithdrawal(initial) });
  const withdrawal = poll.data ?? initial;
  const { refresh } = useBalanceSignal();

  // Every status may move credits: taken when debited, back when refunded.
  useEffect(() => refresh(), [withdrawal.status, refresh]);

  // A read that failed but is tried again (a 503, no answer) still follows the withdrawal.
  const gaveUp = poll.timedOut || (Boolean(poll.error) && !mayPass(poll.error));
  const underWay = !isFinalWithdrawal(withdrawal) && !gaveUp;
  useEffect(() => onUnderWay?.(initial.id, underWay), [onUnderWay, initial.id, underWay]);

  return (
    <div className="withdrawal-progress">
      <p role="status" data-status={withdrawal.status}>
        {repeated ? "This is the withdrawal you sent before, not a second one. " : ""}
        {withdrawalStatusText(withdrawal)}
      </p>
      {poll.error ? <ProblemDisplay error={poll.error} heading="Could not read the withdrawal's status" /> : null}
      {poll.timedOut ? (
        <>
          <p>This is taking longer than usual. The withdrawal continues without this page, and the credits cannot get lost.</p>
          <button type="button" className="button button-quiet" onClick={poll.checkNow}>
            Check again
          </button>
        </>
      ) : null}
    </div>
  );
}
