import { DepositForm } from "./DepositForm";
import { WithdrawForm } from "./WithdrawForm";

export function WalletPage() {
  return (
    <section>
      <h1>Wallet</h1>
      <p>The markets trade in credits. A credit is one euro cent, so 100 credits are EUR 1.00.</p>
      <div className="two-columns">
        <DepositForm />
        <WithdrawForm />
      </div>
    </section>
  );
}
