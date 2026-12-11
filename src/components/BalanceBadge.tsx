import { Link, useLocation } from "react-router";
import { formatMicro } from "../lib/format";
import { usePortfolio } from "../pages/use-portfolio";

/** The balance of the session's organization in the header; nothing while the first read is on its way. */
export function BalanceBadge() {
  const { pathname } = useLocation();
  const { portfolio, error } = usePortfolio({ refreshKey: pathname, limit: 1 });
  if (portfolio === null) return error ? <span className="badge">Balance unavailable</span> : null;
  return (
    <Link className="badge" to="/portfolio" aria-label={`Balance: ${formatMicro(portfolio.balanceMicro)} credits`}>
      {formatMicro(portfolio.balanceMicro)} credits
    </Link>
  );
}
