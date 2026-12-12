import type { ApiClient, Page } from "./types";

// What the web app asks the markets service. contracts/markets.openapi.yaml is the truth.

export const MARKET_STATUSES = ["draft", "opening", "open", "closed", "resolved"] as const;
export type MarketStatus = (typeof MARKET_STATUSES)[number];

export type Outcome = "YES" | "NO";

export interface Market {
  id: string;
  tenantId: string;
  question: string;
  description: string;
  closeTime: string;
  /** Price of YES at the start, two decimals (0.35); NO starts at 1 minus it. */
  startingPrice: number;
  /** Whole credits the creator pays when the market opens. */
  fundingAmount: number;
  status: MarketStatus;
  /** Set once resolved. */
  outcome: Outcome | null;
  version: number;
  /** Subject of the tenant admin who made it; only that one may open it. */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  openedAt: string | null;
  closedAt: string | null;
  closedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface CreateMarketRequest {
  question: string;
  description?: string;
  /** RFC 3339 with a zone. */
  closeTime: string;
  startingPrice: number;
  fundingAmount: number;
}

// The service's rules (contract and its defaults); it checks them again.
export const QUESTION_MIN = 10;
export const QUESTION_MAX = 200;
export const DESCRIPTION_MAX = 2000;
export const FUNDING_MIN = 100;
export const FUNDING_MAX = 100_000;
/** closeTime must be later than now plus this lead and at most 366 days ahead. */
export const CLOSE_LEAD_MINUTES = 5;
export const CLOSE_MAX_DAYS = 366;

const cursorQuery = (cursor: string | null): { cursor: string } | undefined => (cursor ? { cursor } : undefined);

/** Newest first. Without a status filter a tenant admin gets every market and a trader the open, closed and resolved ones. */
export const listMarkets = (api: ApiClient, cursor: string | null = null, signal?: AbortSignal): Promise<Page<Market>> =>
  api.get<Page<Market>>("/v1/markets", { limit: 20, ...cursorQuery(cursor) }, signal);

export const createMarket = (api: ApiClient, body: CreateMarketRequest): Promise<Market> => api.post<Market>("/v1/markets", body);
