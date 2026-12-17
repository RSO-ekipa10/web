import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { getQuote, placeOrder } from "../../api/trading";
import type { Order, Quote, Side } from "../../api/trading";
import { useBalanceSignal } from "../../components/BalanceContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { Stat } from "../../components/Stat";
import { StatusMessage } from "../../components/StatusMessage";
import { formatCredits, formatMicro, formatMicroCredits } from "../../lib/format";
import { formatPrice, formatPriceLimit, formatShares, maxAveragePriceFor } from "../../lib/units";
import { outcomeOpen, useIdempotencyKey } from "../../lib/use-idempotency-key";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { AMOUNT_RULE, AmountField, parseAmount } from "../wallet/AmountField";

const SIDES: readonly Side[] = ["YES", "NO"];

/**
 * Amounts one tap away; any other is typed. Small, because the market maker's offers on a market funded with 1,000
 * credits take only about 60 credits a side.
 */
export const QUICK_AMOUNTS: readonly number[] = [10, 20, 30, 50];

const isMarketNotOpen = (error: unknown): boolean => error instanceof ApiError && error.code === "market_not_open";

/** The most credits the offers take now, from an insufficient_liquidity answer; null when it does not say. */
function liquidityLimitOf(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== "insufficient_liquidity") return null;
  const most = error.extensions["maxAmount"];
  return typeof most === "number" && Number.isSafeInteger(most) && most >= 0 ? most : null;
}

/** What the trader can do about a refusal; the problem display gives trading's own words. */
function adviceFor(error: unknown) {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "market_not_open":
      return "The market does not take buys any more; the page now shows where it stands.";
    case "insufficient_credits":
      return (
        <>
          Your balance is too low for this amount. <Link to="/wallet">Deposit credits</Link> or spend less.
        </>
      );
    case "insufficient_liquidity":
      return "The offers cannot take this many credits right now. Try a smaller amount.";
    case "tenant_suspended":
      return "Your organization is suspended, so nothing can be bought until the platform operator reactivates it.";
    default:
      return null;
  }
}

interface BuyFormProps {
  marketId: string;
  /** Trading says the market is not open (it closed meanwhile): the page reads the market again. */
  onMarketChanged: () => void;
}

/**
 * A trader buys YES or NO shares for whole credits in two steps: a quote (what the cheapest offers give for that amount),
 * then the order. The order carries an Idempotency-Key, kept while the same order is sent again after a 503 or a lost
 * answer, and a price limit of the quoted average plus 1 % (DM-18): when the offers moved in between, trading refuses
 * instead of charging more, and the form shows the new quote.
 */
export function BuyForm({ marketId, onMarketChanged }: BuyFormProps) {
  const api = useApi();
  const { refresh } = useBalanceSignal();
  const keys = useIdempotencyKey(`buy:${marketId}`);
  const [side, setSide] = useState<Side>("YES");
  const [amountText, setAmountText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [priceMoved, setPriceMoved] = useState(false);
  const [busy, setBusy] = useState<"quote" | "buy" | null>(null);
  // The side is kept for the amount the offers can take, which holds for that side only.
  const [failure, setFailure] = useState<{ step: "quote" | "buy"; error: unknown; side: Side } | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  // Trading still quotes for a suspended organization, but refuses its orders.
  const suspended = useCurrentSuspended();

  const amount = parseAmount(amountText);
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  // A quote is good only for the side and the amount it was made for.
  const shownQuote = quote !== null && quote.side === side && quote.amount === amount ? quote : null;

  async function requote(forSide: Side, forAmount: number) {
    try {
      setQuote(await getQuote(api, marketId, forSide, forAmount));
    } catch (error) {
      setQuote(null);
      setFailure({ step: "quote", error, side: forSide });
      if (isMarketNotOpen(error)) onMarketChanged();
    }
  }

  async function quoteFor(forSide: Side, forAmount: number) {
    setBusy("quote");
    await requote(forSide, forAmount);
    setBusy(null);
  }

  function startOver() {
    setFailure(null);
    setOrder(null);
    setPriceMoved(false);
  }

  async function askQuote(event: FormEvent) {
    event.preventDefault();
    startOver();
    setFieldError(amount === null ? AMOUNT_RULE : null);
    if (amount !== null) await quoteFor(side, amount);
  }

  /** Takes the amount the offers can fill for the refused side, and quotes it. */
  async function takeLimit(forSide: Side, most: number) {
    startOver();
    setSide(forSide);
    changeAmount(String(most));
    await quoteFor(forSide, most);
  }

  async function buy(priced: Quote) {
    const request = { marketId, side: priced.side, amount: priced.amount, maxAveragePriceMicro: maxAveragePriceFor(priced.averagePriceMicro) };
    setFailure(null);
    setBusy("buy");
    try {
      const { data } = await placeOrder(api, request, keys.keyFor(`${request.side}:${request.amount}:${request.maxAveragePriceMicro}`));
      keys.done();
      setOrder(data);
      setQuote(null);
      setPriceMoved(false);
      setAmountText("");
      refresh();
    } catch (error) {
      keys.done(error);
      if (error instanceof ApiError && error.code === "price_limit_exceeded") {
        setPriceMoved(true);
        await requote(request.side, request.amount);
      } else {
        // A refusal answered the quote's buy, so its button goes. After a lost answer or a 503 the quote stays: the
        // same order goes again under the same key.
        if (!outcomeOpen(error)) setQuote(null);
        setFailure({ step: "buy", error, side: request.side });
        if (isMarketNotOpen(error)) onMarketChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  const advice = failure ? adviceFor(failure.error) : null;
  const limit = failure ? liquidityLimitOf(failure.error) : null;
  return (
    <section className="card ticket" aria-labelledby="buy-heading" aria-busy={busy !== null}>
      <h2 id="buy-heading">Buy shares</h2>
      {suspended ? <p className="hint">No buying while the organization is suspended. Quotes still work.</p> : null}
      <form noValidate onSubmit={(event) => void askQuote(event)}>
        <fieldset className="side-choice">
          <legend>Side</legend>
          {SIDES.map((value) => (
            <label key={value} className={`side side-${value.toLowerCase()}`}>
              <input type="radio" name="buy-side" value={value} checked={side === value} disabled={busy !== null} onChange={() => setSide(value)} /> {value}
            </label>
          ))}
        </fieldset>
        <AmountField id="buy-amount" label="Credits to spend" value={amountText} error={fieldError} disabled={busy !== null} onChange={changeAmount} />
        <div className="quick-amounts" role="group" aria-label="Quick amounts">
          {QUICK_AMOUNTS.map((value) => (
            <button key={value} type="button" className={amount === value ? "chip chip-active" : "chip"} disabled={busy !== null} onClick={() => changeAmount(String(value))}>
              {value.toLocaleString("en-US")}
            </button>
          ))}
        </div>
        <button type="submit" className="button button-quiet button-block" disabled={busy !== null}>
          Get a quote
        </button>
      </form>
      {shownQuote ? (
        <div className={`quote quote-${shownQuote.side.toLowerCase()}`}>
          {priceMoved ? <p role="status">The price moved since the last quote. This is the new one.</p> : null}
          <dl className="stats stats-compact">
            <Stat label="Shares">
              {formatShares(shownQuote.sharesMicro)} {shownQuote.side}
            </Stat>
            <Stat label="Average price">{formatPrice(shownQuote.averagePriceMicro)}</Stat>
            <Stat label="Cost">{formatMicro(shownQuote.costMicro)} credits</Stat>
            {/* A winning share pays one credit. */}
            <Stat label={`If ${shownQuote.side} wins`} className="stat-payout">
              {formatShares(shownQuote.sharesMicro)} credits
            </Stat>
          </dl>
          <p className="hint">The buy goes through only at an average price of at most {formatPriceLimit(maxAveragePriceFor(shownQuote.averagePriceMicro))}.</p>
          <button
            type="button"
            className={`button button-block button-${shownQuote.side.toLowerCase()}`}
            disabled={busy !== null || suspended}
            onClick={() => void buy(shownQuote)}
          >
            Buy {shownQuote.side} for {formatCredits(shownQuote.amount)}
          </button>
        </div>
      ) : null}
      {busy === "quote" ? <StatusMessage>Getting a quote...</StatusMessage> : null}
      {busy === "buy" ? <StatusMessage>Buying...</StatusMessage> : null}
      {failure ? <ProblemDisplay error={failure.error} heading={failure.step === "quote" ? "No quote" : "Nothing was bought"} /> : null}
      {failure && limit !== null && limit > 0 ? (
        <>
          <p>At most {formatCredits(limit)} can be bought right now.</p>
          <div className="actions">
            <button type="button" className="button button-quiet" disabled={busy !== null} onClick={() => void takeLimit(failure.side, limit)}>
              Get a quote for {formatCredits(limit)}
            </button>
          </div>
        </>
      ) : limit === 0 ? (
        <p>The offers cannot take any credits right now. Try again in a moment.</p>
      ) : advice ? (
        <p>{advice}</p>
      ) : null}
      {order ? (
        <p className="success" role="status">
          You bought {formatShares(order.sharesMicro)} {order.side} shares for {formatMicro(order.costMicro)} credits, {formatPrice(order.averagePriceMicro)} each on
          average. You now hold {formatShares(order.position.yesMicro)} YES and {formatShares(order.position.noMicro)} NO; your balance is{" "}
          {formatMicroCredits(order.balanceMicro)}.
        </p>
      ) : null}
    </section>
  );
}
