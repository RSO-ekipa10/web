import { formatCredits, formatMicroCredits } from "../../lib/format";
import { usePortfolio } from "../use-portfolio";
import { DepositForm } from "./DepositForm";
import { WithdrawForm } from "./WithdrawForm";

export function WalletPage() {
  const { portfolio, error } = usePortfolio();
  return (
    <section>
      <h1>Wallet</h1>
      <p>The markets trade in credits. A credit is one euro cent, so 100 credits are EUR 1.00.</p>
      {portfolio ? (
        <dl className="details">
          <dt>Balance</dt>
          <dd>{formatMicroCredits(portfolio.balanceMicro)}</dd>
          <dt>You can withdraw</dt>
          <dd>{formatCredits(portfolio.withdrawableCredits)}</dd>
        </dl>
      ) : null}
      {/* The forms work without it; trading checks the amount anyway. */}
      {error && !portfolio ? <p>Your balance could not be read right now.</p> : null}
      <div className="two-columns">
        <DepositForm />
        <WithdrawForm withdrawable={portfolio?.withdrawableCredits ?? null} />
      </div>
    </section>
  );
}
