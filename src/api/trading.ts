import type { ApiClient } from "./types";

// What the web app reads from trading so far: the caller's portfolio. contracts/trading.openapi.yaml is the truth.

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

export interface Portfolio {
  /** Micro-credits: 1 credit is 1,000,000. */
  balanceMicro: number;
  /** Whole credits a withdrawal could take right now. */
  withdrawableCredits: number;
  positions: PortfolioPosition[];
  recentTrades: unknown[];
  payouts: unknown[];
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
