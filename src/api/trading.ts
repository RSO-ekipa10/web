import type { Outcome } from "./markets";
import type { ApiClient, ApiResponse } from "./types";

// What the web app asks trading: the caller's portfolio, quotes, buys and sales. contracts/trading.openapi.yaml is the truth.

export type MarketStatus = "funded" | "open" | "closed" | "resolved";

export interface PortfolioPosition {
  marketId: string;
  /** Shares in micro-units: 1 share is 1,000,000. */
  yesMicro: number;
  noMicro: number;
  /** Null while trading has not learnt the market yet. */
  question: string | null;
  status: MarketStatus | null;
  closeTime: string | null;
}

export interface FundedMarket {
  marketId: string;
  question: string | null;
  status: MarketStatus | null;
  fundingMicro: number | null;
  returnedMicro: number | null;
  settledAt: string | null;
}

/** One of the caller's buys or sales. Trading sends no question with it, nor with a payout. */
export interface PortfolioTrade {
  tradeId: string;
  marketId: string;
  kind: "buy" | "sale";
  side: Side;
  sharesMicro: number;
  /** What the shares bought cost; for a sale, those of the other side. */
  costMicro: number;
  /** What a sale brought; null for a buy. */
  proceedsMicro: number | null;
  /** Per share: paid for a buy, received for a sale. */
  averagePriceMicro: number;
  tradeSequence: number;
  executedAt: string;
}

export interface Payout {
  marketId: string;
  /**
   * "winnings" of a market resolved YES or NO, 0 when the caller held the losing side; "refund" from one resolved INVALID;
   * "returned" is what was left of the funding, for the admin who paid it.
   */
  kind: "winnings" | "refund" | "returned";
  amountMicro: number;
  /** Null for "returned". */
  outcome: Outcome | null;
  paidAt: string;
}

export interface Portfolio {
  /** Micro-credits: 1 credit is 1,000,000. */
  balanceMicro: number;
  /** Whole credits a withdrawal could take right now. */
  withdrawableCredits: number;
  positions: PortfolioPosition[];
  /** Newest first, like the payouts. */
  recentTrades: PortfolioTrade[];
  payouts: Payout[];
  /** Tenant admins only; null for traders. */
  fundedMarkets: FundedMarket[] | null;
}

export interface PortfolioOptions {
  /** Entries of recentTrades and payouts, 1 to 100; the service's default is 20. */
  limit?: number;
  signal?: AbortSignal;
}

export const getPortfolio = (api: ApiClient, { limit, signal }: PortfolioOptions = {}): Promise<Portfolio> =>
  api.get<Portfolio>("/v1/trading/portfolio", { limit }, signal);

export type Side = "YES" | "NO";

/** One price level a buy takes shares from: microcredits per share on the 0.01 grid. */
export interface Fill {
  priceMicro: number;
  sharesMicro: number;
  costMicro: number;
}

/** What `amount` credits would buy now; the next trade moves the offers, so an order sets a price limit. */
export interface Quote {
  marketId: string;
  side: Side;
  amount: number;
  sharesMicro: number;
  costMicro: number;
  /** Cost per share in microcredits, rounded up. */
  averagePriceMicro: number;
  worstPriceMicro: number;
  fills: Fill[];
  tradeSequence: number;
  quotedAt: string;
}

export interface OrderRequest {
  marketId: string;
  side: Side;
  /** Whole credits to spend. */
  amount: number;
  /** The order fills only if its average price is at most this: trading refuses rather than charge more than quoted. */
  maxAveragePriceMicro?: number;
}

export interface Order extends Omit<Quote, "quotedAt"> {
  tradeId: string;
  executedAt: string;
  /** The buyer's balance after the trade. */
  balanceMicro: number;
  position: { marketId: string; yesMicro: number; noMicro: number };
}

export const getQuote = (api: ApiClient, marketId: string, side: Side, amount: number, signal?: AbortSignal): Promise<Quote> =>
  api.get<Quote>("/v1/trading/quote", { marketId, side, amount }, signal);

/** Traders only. 201 filled; 200 when the key and body were sent before (nothing bought again). Fill or kill. */
export const placeOrder = (api: ApiClient, order: OrderRequest, idempotencyKey: string): Promise<ApiResponse<Order>> =>
  api.request<Order>("/v1/trading/orders", { method: "POST", body: order, idempotencyKey });

/** What `sharesMicro` of `side` would bring now; the next trade moves the offers, so a sale sets a minimum. */
export interface SaleQuote {
  marketId: string;
  side: Side;
  sharesMicro: number;
  /** Microcredits the seller gets: one credit per share, less what the other side's shares cost. */
  proceedsMicro: number;
  /** Received per share, rounded down. */
  averagePriceMicro: number;
  costMicro: number;
  /** The levels of the other side bought. */
  fills: Fill[];
  tradeSequence: number;
  quotedAt: string;
}

export interface SaleRequest {
  marketId: string;
  side: Side;
  sharesMicro: number;
  /** The shares are sold only if they bring at least this many microcredits. */
  minProceedsMicro?: number;
}

export interface Sale extends Omit<SaleQuote, "quotedAt">, Pick<Order, "tradeId" | "executedAt" | "balanceMicro" | "position"> {}

/** Does not look at what the caller holds; the sale does. */
export const getSaleQuote = (api: ApiClient, marketId: string, side: Side, sharesMicro: number, signal?: AbortSignal): Promise<SaleQuote> =>
  api.get<SaleQuote>("/v1/trading/sale-quote", { marketId, side, sharesMicro }, signal);

/** Traders only. 201 sold; 200 when the key and body were sent before (nothing sold again). Fill or kill. */
export const sellShares = (api: ApiClient, sale: SaleRequest, idempotencyKey: string): Promise<ApiResponse<Sale>> =>
  api.request<Sale>("/v1/trading/sales", { method: "POST", body: sale, idempotencyKey });
