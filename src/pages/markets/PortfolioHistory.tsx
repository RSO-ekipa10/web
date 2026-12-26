import type { Payout, PortfolioTrade } from "../../api/trading";
import { Time } from "../../components/Time";
import { formatMicro } from "../../lib/format";
import { formatPrice, formatShares } from "../../lib/units";
import { MarketLink } from "./MarketVisuals";

/** The questions known, by market id: trading sends its trades and payouts without them. */
type Questions = ReadonlyMap<string, string>;

/** The user's newest buys and sales, as many as trading sends. */
export function Trades({ trades, questions }: { trades: PortfolioTrade[]; questions: Questions }) {
  if (trades.length === 0) return <p>You have not traded yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">Your recent trades, the newest first</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Trade</th>
            <th scope="col">Shares</th>
            <th scope="col">Average price</th>
            <th scope="col">Credits</th>
            <th scope="col">Time</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((trade) => (
            <tr key={trade.tradeId}>
              <th scope="row">
                <MarketLink marketId={trade.marketId} question={questions.get(trade.marketId) ?? null} />
              </th>
              <td data-label="Trade">
                {trade.kind === "buy" ? "Bought" : "Sold"} <span className={trade.side === "YES" ? "shares-yes" : "shares-no"}>{trade.side}</span>
              </td>
              <td data-label="Shares">{formatShares(trade.sharesMicro)}</td>
              <td data-label="Average price">{formatPrice(trade.averagePriceMicro)}</td>
              <td data-label="Credits">{trade.kind === "buy" ? `Paid ${formatMicro(trade.costMicro)}` : `Received ${formatMicro(trade.proceedsMicro ?? 0)}`}</td>
              <td data-label="Time">
                <Time value={trade.executedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PAYOUT_LABELS: Readonly<Record<Payout["kind"], string>> = { winnings: "Winnings", refund: "Refund", returned: "Funding returned" };

/** Whoever held only the losing side gets an entry of 0 credits, which is no winnings. */
const payoutLabel = ({ kind, amountMicro }: Payout): string => (kind === "winnings" && amountMicro === 0 ? "Nothing won" : PAYOUT_LABELS[kind]);

/** What settled markets paid the user. */
export function Payouts({ payouts, questions }: { payouts: Payout[]; questions: Questions }) {
  if (payouts.length === 0) return <p>No market has paid you yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">What settled markets paid you, the newest first</caption>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Payout</th>
            <th scope="col">Outcome</th>
            <th scope="col">Credits</th>
            <th scope="col">Time</th>
          </tr>
        </thead>
        <tbody>
          {payouts.map((payout) => (
            <tr key={`${payout.marketId} ${payout.kind}`}>
              <th scope="row">
                <MarketLink marketId={payout.marketId} question={questions.get(payout.marketId) ?? null} />
              </th>
              <td data-label="Payout">{payoutLabel(payout)}</td>
              <td data-label="Outcome">{payout.outcome ?? "-"}</td>
              <td data-label="Credits">{formatMicro(payout.amountMicro)}</td>
              <td data-label="Time">
                <Time value={payout.paidAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
