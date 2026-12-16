import { Link, useLocation } from "react-router";
import { formatMicro } from "../lib/format";
import { usePortfolio } from "../pages/use-portfolio";

/** The balance of the session's organization in the header; nothing while the first read is on its way. */
export function BalanceBadge() {
  const { pathname } = useLocation();
  const { portfolio, error } = usePortfolio({ refreshKey: pathname, limit: 1 });
  if (portfolio === null) return error ? <span className="balance balance-unavailable">Balance unavailable</span> : null;
  const amount = formatMicro(portfolio.balanceMicro);
  return (
    <Link className="balance" to="/portfolio" aria-label={`Balance: ${amount} credits`}>
      <span className="balance-label">Balance</span>
      <span className="balance-amount">{amount}</span>
      <span className="balance-unit">credits</span>
    </Link>
  );
}
