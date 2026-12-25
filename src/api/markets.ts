import type { ApiClient, Page } from "./types";

// What the web app asks the markets service. contracts/markets.openapi.yaml is the truth.

export const MARKET_STATUSES = ["draft", "opening", "open", "closed", "resolved"] as const;
export type MarketStatus = (typeof MARKET_STATUSES)[number];

/** INVALID: the question could not be answered. No side won, and trading gives the traders back what they paid. */
export type Outcome = "YES" | "NO" | "INVALID";

/** Whom a share link is for: the organization's members, the verified e-mail addresses on its list, or anybody. */
export type LinkType = "members" | "profiles" | "everyone";

/** Who may make share links of a market, and of which types; chosen with the market and fixed from then on. */
export interface SharingPolicy {
  whoMayShare: "none" | "admins" | "members";
  linkTypes: LinkType[];
}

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
  /** The tenant admin's subject, or "system:auto-close" when the service closed it at its close time. */
  closedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  sharing: SharingPolicy;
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

const segment = encodeURIComponent;

/** A trader gets 404 for a draft or an opening market. */
export const getMarket = (api: ApiClient, id: string, signal?: AbortSignal): Promise<Market> => api.get<Market>(`/v1/markets/${segment(id)}`, undefined, signal);

/**
 * Only the tenant admin who made the draft; trading takes the funding from that admin's credits. 200 when funded (open),
 * 202 while the outcome of the funding call is not known yet (opening, settled by markets in the background).
 */
export const openMarket = (api: ApiClient, id: string): Promise<Market> => api.post<Market>(`/v1/markets/${segment(id)}/open`);

/** Any tenant admin of the organization, while the market is open. */
export const closeMarket = (api: ApiClient, id: string): Promise<Market> => api.post<Market>(`/v1/markets/${segment(id)}/close`);

/** Any tenant admin of the organization, while the market is closed. */
export const resolveMarket = (api: ApiClient, id: string, outcome: Outcome): Promise<Market> =>
  api.post<Market>(`/v1/markets/${segment(id)}/resolve`, { outcome });
