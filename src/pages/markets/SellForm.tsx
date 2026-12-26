import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError, isOutcomeUnknown } from "../../api/errors";
import { getSaleQuote, sellShares } from "../../api/trading";
import type { PortfolioPosition, Sale, SaleQuote, Side } from "../../api/trading";
import { useBalanceSignal } from "../../components/BalanceContext";
import { Field } from "../../components/Field";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { useFocusBack } from "../../lib/focus";
import { formatMicro, formatMicroCredits } from "../../lib/format";
import { formatPrice, formatShares, minProceedsFor, parseShares, sharesText } from "../../lib/units";
import { useIdempotencyKey } from "../../lib/use-idempotency-key";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { amountOf, isMarketNotOpen, SideChoice } from "./trade-parts";

const SHARES_RULE = "Enter a number of shares, with at most six decimals.";

/** What the trader can do about a refusal; the problem display gives trading's own words. */
function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "market_not_open":
      return "The market does not take sales any more; the page now shows where it stands.";
    case "insufficient_shares":
      return "You hold fewer shares than that. The page now reads again what you hold.";
    case "insufficient_liquidity":
      return "The offers cannot take this many shares right now. Try fewer.";
    case "tenant_suspended":
      return "Your organization is suspended, so nothing can be sold until the platform operator reactivates it.";
    default:
      return null;
  }
}

interface SellFormProps {
  marketId: string;
  /** What the trader holds in the market; null while it is not known, and then trading decides. */
  position: Pick<PortfolioPosition, "yesMicro" | "noMicro"> | null;
  /** Trading says the market is not open (it closed meanwhile): the page reads the market again. */
  onMarketChanged: () => void;
  /** The trade is made; market-data includes it a moment later, under this sequence. */
  onTraded: (tradeSequence: number) => void;
}

/**
 * A trader gives YES or NO shares back for credits, in the same two steps as a purchase: a quote, then the sale. The sale
 * carries an Idempotency-Key, kept while the same sale is sent again after a 503 or a lost answer, and a minimum of the
 * quoted proceeds less 1 %: when the offers moved in between, trading refuses instead of paying less, and the form shows
 * the new quote.
 */
export function SellForm({ marketId, position, onMarketChanged, onTraded }: SellFormProps) {
  const api = useApi();
  const { refresh } = useBalanceSignal();
  const keys = useIdempotencyKey(`sell:${marketId}`);
  const [chosenSide, setChosenSide] = useState<Side | null>(null);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [quote, setQuote] = useState<SaleQuote | null>(null);
  const [priceMoved, setPriceMoved] = useState(false);
  const [busy, setBusy] = useState<"quote" | "sell" | null>(null);
  const [failure, setFailure] = useState<{ step: "quote" | "sell"; error: unknown; side: Side } | null>(null);
  const [sale, setSale] = useState<Sale | null>(null);
  // Trading still quotes for a suspended organization, but refuses its sales.
  const suspended = useCurrentSuspended();
  const quoteButton = useRef<HTMLButtonElement>(null);
  useFocusBack(busy !== null, quoteButton);

  const side = chosenSide ?? (position && position.yesMicro === 0 && position.noMicro > 0 ? "NO" : "YES");
  const held = position && (side === "YES" ? position.yesMicro : position.noMicro);
  const shares = parseShares(text);
  // A quote is good only for the side and the shares it was made for.
  const shownQuote = quote !== null && quote.side === side && quote.sharesMicro === shares ? quote : null;

  // The error may be about what is held of the other side.
  const changeSide = (value: Side) => {
    setChosenSide(value);
    setFieldError(null);
  };
  const changeShares = (value: string) => {
    setText(value);
    setFieldError(null);
  };

  async function requote(forSide: Side, sharesMicro: number) {
    try {
      setQuote(await getSaleQuote(api, marketId, forSide, sharesMicro));
    } catch (error) {
      setQuote(null);
      setFailure({ step: "quote", error, side: forSide });
      if (isMarketNotOpen(error)) onMarketChanged();
    }
  }

  async function quoteFor(forSide: Side, sharesMicro: number) {
    setFailure(null);
    setSale(null);
    setPriceMoved(false);
    // From now on the side stays, whatever the position becomes.
    setChosenSide(forSide);
    setBusy("quote");
    await requote(forSide, sharesMicro);
    setBusy(null);
  }

  async function askQuote(event: FormEvent) {
    event.preventDefault();
    const problem = shares === null ? SHARES_RULE : held !== null && shares > held ? `You hold only ${sharesText(held)} ${side} shares.` : null;
    setFieldError(problem);
    if (problem === null && shares !== null) await quoteFor(side, shares);
  }

  async function takeLimit(forSide: Side, most: number) {
    changeShares(sharesText(most));
    await quoteFor(forSide, most);
  }

  async function sell(priced: SaleQuote) {
    const request = { marketId, side: priced.side, sharesMicro: priced.sharesMicro, minProceedsMicro: minProceedsFor(priced.proceedsMicro) };
    setFailure(null);
    setBusy("sell");
    try {
      const { data } = await sellShares(api, request, keys.keyFor(`${request.side}:${request.sharesMicro}:${request.minProceedsMicro}`));
      keys.done();
      setSale(data);
      onTraded(data.tradeSequence);
      setQuote(null);
      setPriceMoved(false);
      setText("");
      refresh();
    } catch (error) {
      keys.done(error);
      if (error instanceof ApiError && error.code === "proceeds_below_minimum") {
        setPriceMoved(true);
        await requote(request.side, request.sharesMicro);
      } else {
        // As for a purchase: only a lost answer or a 503 leaves the quote, to send the same sale under the same key.
        if (!isOutcomeUnknown(error) && !(error instanceof ApiError && error.isRetryable)) setQuote(null);
        setFailure({ step: "sell", error, side: request.side });
        if (isMarketNotOpen(error)) onMarketChanged();
        if (error instanceof ApiError && error.code === "insufficient_shares") refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  // Once the trader has begun here the form stays, also when the last share is sold.
  const untouched = quote === null && sale === null && failure === null && busy === null;
  if (untouched && position !== null && position.yesMicro === 0 && position.noMicro === 0) {
    return (
      <section className="card ticket" aria-labelledby="sell-heading">
        <h2 id="sell-heading">Sell shares</h2>
        <p className="hint">You hold no shares in this market.</p>
      </section>
    );
  }

  const advice = failure ? adviceFor(failure.error) : null;
  const limit = failure ? amountOf(failure.error, "insufficient_liquidity", "maxSharesMicro") : null;
  return (
    <section className="card ticket" aria-labelledby="sell-heading" aria-busy={busy !== null}>
      <h2 id="sell-heading">Sell shares</h2>
      {suspended ? <p className="hint">No selling while the organization is suspended. Quotes still work.</p> : null}
      <form noValidate onSubmit={(event) => void askQuote(event)}>
        <SideChoice name="sell-side" value={side} disabled={busy !== null} onChange={changeSide} />
        <Field id="sell-shares" label="Shares to sell" hint={held === null ? null : `You hold ${formatShares(held)} ${side} shares.`} error={fieldError}>
          {(control) => (
            <input {...control} type="text" inputMode="decimal" autoComplete="off" value={text} disabled={busy !== null} onChange={(event) => changeShares(event.target.value)} />
          )}
        </Field>
        {held ? (
          <div className="quick-amounts">
            <button type="button" className={shares === held ? "chip chip-active" : "chip"} disabled={busy !== null} onClick={() => changeShares(sharesText(held))}>
              All {side} shares
            </button>
          </div>
        ) : null}
        <button type="submit" className="button button-quiet button-block" ref={quoteButton} disabled={busy !== null}>
          Get a sale quote
        </button>
      </form>
      {shownQuote ? (
        <div className="quote">
          {priceMoved ? <p role="status">The price moved since the last quote. This is the new one.</p> : null}
          <dl className="stats stats-compact">
            <Stat label="Shares">
              {formatShares(shownQuote.sharesMicro)} {shownQuote.side}
            </Stat>
            <Stat label="Average price">{formatPrice(shownQuote.averagePriceMicro)}</Stat>
            <Stat label="You get" className="stat-payout">
              {formatMicro(shownQuote.proceedsMicro)} credits
            </Stat>
          </dl>
          {shownQuote.proceedsMicro === 0 ? (
            <p className="hint">These shares would bring nothing right now, so they cannot be sold.</p>
          ) : (
            <>
              <p className="hint">The sale goes through only when it brings at least {formatMicro(minProceedsFor(shownQuote.proceedsMicro))} credits.</p>
              <button type="button" className="button button-block" disabled={busy !== null || suspended} onClick={() => void sell(shownQuote)}>
                Sell {formatShares(shownQuote.sharesMicro)} {shownQuote.side} shares
              </button>
            </>
          )}
        </div>
      ) : null}
      {busy === "quote" ? <StatusMessage>Getting a quote...</StatusMessage> : null}
      {busy === "sell" ? <StatusMessage>Selling...</StatusMessage> : null}
      {failure ? <ProblemDisplay error={failure.error} heading={failure.step === "quote" ? "No quote" : "Nothing was sold"} /> : null}
      {failure && limit ? (
        <>
          <p>At most {sharesText(limit)} shares can be sold right now.</p>
          <div className="actions">
            <button type="button" className="button button-quiet" disabled={busy !== null} onClick={() => void takeLimit(failure.side, limit)}>
              Get a quote for {sharesText(limit)} shares
            </button>
          </div>
        </>
      ) : limit === 0 ? (
        <p>The offers cannot take any shares right now. Try again in a moment.</p>
      ) : advice ? (
        <p>{advice}</p>
      ) : null}
      {sale ? (
        <p className="success" role="status">
          You sold {formatShares(sale.sharesMicro)} {sale.side} shares for {formatMicro(sale.proceedsMicro)} credits, {formatPrice(sale.averagePriceMicro)} each on average. You
          now hold {formatShares(sale.position.yesMicro)} YES and {formatShares(sale.position.noMicro)} NO; your balance is {formatMicroCredits(sale.balanceMicro)}.
        </p>
      ) : null}
    </section>
  );
}
