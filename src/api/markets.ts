import { ApiError } from "./errors";
import type { ApiClient, Page } from "./types";

// What the web app asks the markets service. contracts/markets.openapi.yaml is the truth.

export const MARKET_STATUSES = ["draft", "opening", "open", "closed", "resolved"] as const;
export type MarketStatus = (typeof MARKET_STATUSES)[number];

/** INVALID: the question could not be answered. No side won, and trading gives the traders back what they paid less what their sales brought. */
export type Outcome = "YES" | "NO" | "INVALID";

/** Whom a share link is for: the organization's members, the verified e-mail addresses on its list, or anybody. */
export const LINK_TYPES = ["members", "profiles", "everyone"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const LINK_TYPE_LABELS: Readonly<Record<LinkType, string>> = {
  members: "Members of the organization",
  profiles: "Chosen people",
  everyone: "Everyone who has the link",
};

export type WhoMayShare = "none" | "admins" | "members";

/** Who may make share links of a market, and of which types; chosen with the market and fixed from then on. */
export interface SharingPolicy {
  whoMayShare: WhoMayShare;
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
  sharing: SharingPolicy;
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

export interface ListMarketsQuery {
  status?: MarketStatus | undefined;
  cursor?: string | null;
}

/** Newest first. Without a status filter a tenant admin gets every market and a trader the open, closed and resolved ones. */
export const listMarkets = (api: ApiClient, { status, cursor }: ListMarketsQuery = {}, signal?: AbortSignal): Promise<Page<Market>> =>
  api.get<Page<Market>>("/v1/markets", { status, limit: 20, cursor }, signal);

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

/** The most addresses one link for chosen people takes. */
export const LINK_ADDRESSES_MAX = 50;

export interface ShareLink {
  id: string;
  marketId: string;
  type: LinkType;
  /** A revoked link stays "revoked" after its expiry. */
  status: "active" | "expired" | "revoked";
  /** The addresses of a link for chosen people; empty for the other types. */
  emails: string[];
  /** Subject of the member who made it. */
  createdBy: string;
  createdAt: string;
  /** Null for a link that works until it is revoked. */
  expiresAt: string | null;
  revokedAt: string | null;
}

/** The one answer that holds the token; the service keeps a hash. */
export interface CreatedShareLink extends ShareLink {
  token: string;
  /** "/share#<token>", for the origin of the web app. */
  urlPath: string;
}

export interface CreateShareLinkRequest {
  type: LinkType;
  /** For the type "profiles" only, which needs at least one. */
  emails?: string[];
  expiresAt?: string;
}

/** The types of link this member may make now: none before the market opens, or when its policy leaves them out. */
export function linkTypesFor({ status, sharing }: Pick<Market, "status" | "sharing">, isAdmin: boolean): LinkType[] {
  if (status === "draft" || status === "opening") return [];
  if (sharing.whoMayShare === "none" || (sharing.whoMayShare === "admins" && !isAdmin)) return [];
  return LINK_TYPES.filter((type) => sharing.linkTypes.includes(type));
}

const shareLinksOf = (marketId: string): string => `/v1/markets/${segment(marketId)}/share-links`;

export const createShareLink = (api: ApiClient, marketId: string, body: CreateShareLinkRequest): Promise<CreatedShareLink> =>
  api.post<CreatedShareLink>(shareLinksOf(marketId), body);

/** Newest first: every link of the market for a tenant admin, the own ones for a trader. No tokens. */
export const listShareLinks = (api: ApiClient, marketId: string, cursor: string | null = null, signal?: AbortSignal): Promise<Page<ShareLink>> =>
  api.get<Page<ShareLink>>(shareLinksOf(marketId), { cursor }, signal);

/** Whoever made the link, or a tenant admin; also in a suspended organization. Repeating it changes nothing. */
export async function revokeShareLink(api: ApiClient, marketId: string, linkId: string): Promise<void> {
  await api.request(`${shareLinksOf(marketId)}/${segment(linkId)}`, { method: "DELETE" });
}

/** 32 random bytes in base64url. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const NEXT_ACTIONS = ["sign_in", "join", "switch_organization", "trade"] as const;
/** What the caller can do with a share link, as markets sees it: it knows the organization of the token, no other membership. */
export type NextAction = (typeof NEXT_ACTIONS)[number];

/** What a share link shows of its market. */
export interface SharedMarket {
  linkType: LinkType;
  market: Pick<Market, "id" | "question" | "status" | "closeTime">;
  /** The alias is the tenant id; the name is null when markets does not know it. */
  organization: { alias: string; name: string | null };
  /** Empty: nothing to do now. The market is not open, or the organization is suspended. */
  next: NextAction[];
}

/** Works without a session too. Whoever has the token has the link, so it goes in the body, never in an address. */
export const lookupSharedMarket = (api: ApiClient, token: string, signal?: AbortSignal): Promise<SharedMarket> =>
  api.post<SharedMarket>("/v1/shared-markets/lookup", { token }, signal ? { signal } : {});

/** A link that works, but not for this caller. */
export interface LinkRefusal {
  /** Only for somebody who may be a member of the organization in another session. */
  organization: string | null;
  next: NextAction[];
}

/** The members a 403 share_link_not_permitted adds to its problem; null for any other error. */
export function linkRefusalOf(error: unknown): LinkRefusal | null {
  if (!(error instanceof ApiError) || error.code !== "share_link_not_permitted") return null;
  const { organization, next } = error.extensions;
  const name = typeof organization === "object" && organization !== null && "name" in organization ? organization.name : null;
  const offered: unknown[] = Array.isArray(next) ? next : [];
  return { organization: typeof name === "string" ? name : null, next: NEXT_ACTIONS.filter((action) => offered.includes(action)) };
}
