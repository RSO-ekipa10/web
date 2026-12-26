import { useEffect, useRef, useState } from "react";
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
import { useFocusBack } from "../../lib/focus";
import { formatCredits, formatMicro, formatMicroCredits } from "../../lib/format";
import { formatPrice, formatPriceLimit, formatShares, maxAveragePriceFor } from "../../lib/units";
import { useIdempotencyKey } from "../../lib/use-idempotency-key";
import { useCurrentSuspended } from "../../organizations/OrganizationsContext";
import { AMOUNT_RULE, AmountField, parseAmount } from "../wallet/AmountField";
import { earlierTrades, orderOf, orderSignature } from "./sent-trades";
import type { SentOrder } from "./sent-trades";
import { amountOf, isMarketNotOpen, LapsedTradeNotice, OpenTradeNotice, OpenTradeWarning, SideChoice } from "./trade-parts";
import type { OpenTrade } from "./trade-parts";

/**
 * Amounts one tap away; any other is typed. Small, because the market maker's offers on a market funded with 1,000
 * credits take only about 60 credits a side.
 */
export const QUICK_AMOUNTS: readonly number[] = [10, 20, 30, 50];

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
  /** The trade is made; market-data includes it a moment later, under this sequence. */
  onTraded: (tradeSequence: number) => void;
  /** False once trading has ended: then only what became of an order is left of the form. */
  open: boolean;
  /** True while the form must stay on the page: an order is on its way or its answer was lost, or there is one to read. */
  onUnsettled: (unsettled: boolean) => void;
}

/**
 * A trader buys YES or NO shares for whole credits in two steps: a quote (what the cheapest offers give for that amount),
 * then the order. The order carries an Idempotency-Key and a price limit of the quoted average plus 1 %: when the offers
 * moved in between, trading refuses instead of charging more, and the form shows the new quote. An order whose answer was
 * lost stays listed, to be sent again as it was under the same key, also while the trader asks for other quotes and after
 * a reload.
 */
export function BuyForm({ marketId, onMarketChanged, onTraded, open, onUnsettled }: BuyFormProps) {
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
  const [order, setOrder] = useState<{ data: Order; repeated: boolean } | null>(null);
  const [openOrders, setOpenOrders] = useState<OpenTrade<SentOrder>[]>(() => earlierTrades(keys.openSignatures(), marketId, orderOf));
  // The key of the one to be sent again was gone.
  const [lapsed, setLapsed] = useState(false);
  // The last request was one of those: what became of it is still told when trading has ended meanwhile.
  const [resent, setResent] = useState(false);
  // Trading still quotes for a suspended organization, but refuses its orders.
  const suspended = useCurrentSuspended();
  const quoteButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusBack(busy !== null, open ? quoteButton : heading);

  const unsettled = busy === "buy" || openOrders.length > 0 || (!open && order !== null) || lapsed || (resent && (failure !== null || priceMoved));
  useEffect(() => onUnsettled(unsettled), [unsettled, onUnsettled]);

  const amount = parseAmount(amountText);
  const changeAmount = (value: string) => {
    setAmountText(value);
    setFieldError(null);
  };
  // A quote is good only for the side and the amount it was made for.
  const shownQuote = open && quote !== null && quote.side === side && quote.amount === amount ? quote : null;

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
    setResent(false);
    setLapsed(false);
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

  function forget(signature: string) {
    keys.forget(signature);
    setOpenOrders((orders) => orders.filter((other) => other.signature !== signature));
    // The button that was pressed goes.
    heading.current?.focus();
  }

  async function buy(request: SentOrder) {
    const signature = orderSignature(request);
    const withoutThis = (orders: OpenTrade<SentOrder>[]) => orders.filter((other) => other.signature !== signature);
    const repeat = openOrders.some((other) => other.signature === signature);
    startOver();
    if (repeat && !keys.holds(signature)) {
      forget(signature);
      setLapsed(true);
      return;
    }
    setResent(repeat);
    setBusy("buy");
    try {
      const { data, status } = await placeOrder(api, request, keys.keyFor(signature));
      keys.done();
      setOpenOrders(withoutThis);
      setOrder({ data, repeated: status === 200 });
      onTraded(data.tradeSequence);
      setQuote(null);
      setAmountText("");
      refresh();
    } catch (error) {
      if (keys.done(error)) {
        setOpenOrders((orders) => [...withoutThis(orders), { signature, request, error }]);
        setQuote(null);
        // If it went through, the balance and the shares held show it.
        refresh();
        return;
      }
      setOpenOrders(withoutThis);
      if (error instanceof ApiError && error.code === "price_limit_exceeded") {
        setPriceMoved(true);
        // The form may hold another order by now, and shows a quote only for what it holds.
        setSide(request.side);
        changeAmount(String(request.amount));
        await requote(request.side, request.amount);
      } else {
        // A refusal answered the quote's buy, so its button goes. After a 429 or a 503 the quote stays to be tried again.
        if (!(error instanceof ApiError && error.isRetryable)) setQuote(null);
        setFailure({ step: "buy", error, side: request.side });
        if (isMarketNotOpen(error)) onMarketChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  if (!open && !unsettled) return null;
  const next = shownQuote && { marketId, side: shownQuote.side, amount: shownQuote.amount, maxAveragePriceMicro: maxAveragePriceFor(shownQuote.averagePriceMicro) };
  const advice = failure ? adviceFor(failure.error) : null;
  const limit = open && failure ? amountOf(failure.error, "insufficient_liquidity", "maxAmount") : null;
  return (
    <section className="card ticket" aria-labelledby="buy-heading" aria-busy={busy !== null}>
      <h2 id="buy-heading" ref={heading} tabIndex={-1}>Buy shares</h2>
      {open && suspended ? <p className="hint">No buying while the organization is suspended. Quotes still work.</p> : null}
      {open ? (
        <form noValidate onSubmit={(event) => void askQuote(event)}>
          <SideChoice name="buy-side" value={side} disabled={busy !== null} onChange={setSide} />
          <AmountField id="buy-amount" label="Credits to spend" value={amountText} error={fieldError} disabled={busy !== null} onChange={changeAmount} />
          <div className="quick-amounts" role="group" aria-label="Quick amounts">
            {QUICK_AMOUNTS.map((value) => (
              <button key={value} type="button" className={amount === value ? "chip chip-active" : "chip"} disabled={busy !== null} onClick={() => changeAmount(String(value))}>
                {value.toLocaleString("en-US")}
              </button>
            ))}
          </div>
          <button type="submit" className="button button-quiet button-block" ref={quoteButton} disabled={busy !== null}>
            Get a quote
          </button>
        </form>
      ) : null}
      {priceMoved ? (
        <p role="status">
          Nothing was bought, because the price moved since the last quote.{shownQuote ? " This is the new one." : ""}
        </p>
      ) : null}
      {shownQuote && next ? (
        <div className={`quote quote-${shownQuote.side.toLowerCase()}`}>
          {openOrders.length > 0 ? <OpenTradeWarning kind="order" same={openOrders.some(({ signature }) => signature === orderSignature(next))} /> : null}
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
          <p className="hint">The buy goes through only at an average price of at most {formatPriceLimit(next.maxAveragePriceMicro)}.</p>
          <button
            type="button"
            className={`button button-block button-${shownQuote.side.toLowerCase()}`}
            disabled={busy !== null || suspended}
            onClick={() => void buy(next)}
          >
            Buy {shownQuote.side} for {formatCredits(shownQuote.amount)}
          </button>
        </div>
      ) : null}
      {busy === "quote" ? <StatusMessage>Getting a quote...</StatusMessage> : null}
      {busy === "buy" ? <StatusMessage>Buying...</StatusMessage> : null}
      {openOrders.map(({ signature, request, error }) => (
        <OpenTradeNotice
          key={signature}
          what={`you bought ${request.side} for ${formatCredits(request.amount)}`}
          kind="order"
          limit={`at an average price of at most ${formatPriceLimit(request.maxAveragePriceMicro)}`}
          error={error}
          disabled={busy !== null}
          onRepeat={() => void buy(request)}
          onForget={() => forget(signature)}
        />
      ))}
      {lapsed ? <LapsedTradeNotice kind="order" /> : null}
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
          {order.repeated ? "The first try had gone through, and nothing was bought twice. " : ""}
          You bought {formatShares(order.data.sharesMicro)} {order.data.side} shares for {formatMicro(order.data.costMicro)} credits,{" "}
          {formatPrice(order.data.averagePriceMicro)} each on average. You {order.repeated ? "then held" : "now hold"} {formatShares(order.data.position.yesMicro)} YES and{" "}
          {formatShares(order.data.position.noMicro)} NO; your balance {order.repeated ? "was" : "is"} {formatMicroCredits(order.data.balanceMicro)}.
        </p>
      ) : null}
    </section>
  );
}
