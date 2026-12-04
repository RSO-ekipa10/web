import type { DepositFailureReason, Withdrawal } from "../../api/payments";
import { formatAmount } from "../../lib/format";

/** Why a deposit failed, and what to do next. No money moved in any of these cases. */
export function depositFailureText(reason: DepositFailureReason | null): string {
  switch (reason) {
    case "declined":
      return "The payment was declined, so no money was taken. You can try again with another card.";
    case "expired":
      return "The payment page expired before you paid, so no money was taken. Start a new deposit.";
    case "provider_unavailable":
      return "The payment provider could not be reached in time, so no money was taken. Try again later.";
    case null:
      return "The deposit failed and no money was taken.";
  }
}

/** Where a withdrawal stands. A requested one may still wait for trading to take the credits. */
export function withdrawalStatusText(withdrawal: Withdrawal): string {
  const amount = formatAmount(withdrawal.amount);
  switch (withdrawal.status) {
    case "requested":
      return `Requested ${amount}; taking the credits from your balance.`;
    case "debited":
      return `${amount} taken from your balance; the payout is on its way.`;
    case "paid_out":
      return `Paid out: ${amount}.`;
    case "rejected":
      return withdrawal.reason === "trading_unavailable"
        ? "Rejected: trading was not available, so no credits were taken. Try again later."
        : "Rejected: your balance is too low, so no credits were taken.";
    case "failed":
      return "The payout failed; your credits are on their way back to your balance.";
    case "refunded":
      return "The payout failed and your credits are back in your balance.";
  }
}
