import { useAuth } from "../../auth/AuthContext";
import { Stat } from "../../components/Stat";
import { formatCreditsLikeBalance, formatMicroCredits } from "../../lib/format";
import { usePortfolio } from "../use-portfolio";
import { DepositForm } from "./DepositForm";
import { OtherCurrencies } from "./OtherCurrencies";
import { WithdrawForm } from "./WithdrawForm";

export function WalletPage() {
  const { user } = useAuth();
  const { portfolio, error } = usePortfolio();
  return (
    <section>
      <h1>Wallet</h1>
      <p className="page-lede">The markets trade in credits. A credit is one euro cent, so 100 credits are EUR 1.00.</p>
      {portfolio ? (
        <dl className="stats">
          <Stat label="Balance" className="stat-feature">
            {formatMicroCredits(portfolio.balanceMicro)}
          </Stat>
          <Stat label="You can withdraw">{formatCreditsLikeBalance(portfolio.withdrawableCredits)}</Stat>
        </dl>
      ) : null}
      {portfolio ? <OtherCurrencies credits={Math.floor(portfolio.balanceMicro / 1_000_000)} /> : null}
      {/* The forms work without it; trading checks the amount anyway. */}
      {error && !portfolio ? <p>Your balance could not be read right now.</p> : null}
      {/* What the forms list and report belongs to one user in one organization. */}
      <div className="two-columns" key={`${user?.id ?? ""}.${user?.tenantId ?? ""}`}>
        <DepositForm />
        <WithdrawForm withdrawable={portfolio?.withdrawableCredits ?? null} />
      </div>
    </section>
  );
}
