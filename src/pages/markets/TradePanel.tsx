import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { formatMicroCredits } from "../../lib/format";
import { formatShares } from "../../lib/units";
import { usePortfolio } from "../use-portfolio";
import { BuyForm } from "./BuyForm";
import { SellForm } from "./SellForm";

interface TradePanelProps {
  marketId: string;
  /** Trading says the market is not open (it closed meanwhile): the page reads the market again. */
  onMarketChanged: () => void;
  onTraded: (tradeSequence: number) => void;
}

/** A trader's side of an open market: the balance and the shares held, read again after each trade, then buying and selling. */
export function TradePanel({ marketId, onMarketChanged, onTraded }: TradePanelProps) {
  const { portfolio, error, loading, reload } = usePortfolio({ limit: 1 });
  const held = portfolio?.positions.find((position) => position.marketId === marketId);
  const position = portfolio && { yesMicro: held?.yesMicro ?? 0, noMicro: held?.noMicro ?? 0 };

  return (
    <div className="market-side">
      <section className="card" aria-labelledby="position-heading" aria-busy={loading}>
        <h2 id="position-heading">What you hold</h2>
        {portfolio && position ? (
          <dl className="stats stats-compact">
            <Stat label="Balance">{formatMicroCredits(portfolio.balanceMicro)}</Stat>
            <Stat label="YES shares">{formatShares(position.yesMicro)}</Stat>
            <Stat label="NO shares">{formatShares(position.noMicro)}</Stat>
          </dl>
        ) : null}
        {loading && !portfolio ? <StatusMessage>Loading your balance...</StatusMessage> : null}
        {error && !loading ? (
          <>
            <ProblemDisplay error={error} heading="Could not read what you hold" />
            <button type="button" className="button button-quiet" onClick={reload}>
              Try again
            </button>
          </>
        ) : null}
      </section>
      <BuyForm marketId={marketId} onMarketChanged={onMarketChanged} onTraded={onTraded} />
      {/* Not before the first answer: most traders hold nothing here, and the form would only flash up. After a failed
          read the last answer may be from before a trade, so a sale is not checked against it. */}
      {portfolio || error ? <SellForm marketId={marketId} position={error ? null : position} onMarketChanged={onMarketChanged} onTraded={onTraded} /> : null}
    </div>
  );
}
