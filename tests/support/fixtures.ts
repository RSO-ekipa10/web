import type { AuditEntry } from "../../src/api/audit";
import type { Bucket, History, PricedMarket } from "../../src/api/market-data";
import type { Market, SharedMarket, ShareLink } from "../../src/api/markets";
import type { Deposit, Withdrawal } from "../../src/api/payments";
import type { Me, Member, MyOrganization, Tenant, TenantListItem } from "../../src/api/tenants";
import type { Order, Payout, Portfolio, PortfolioTrade, Quote } from "../../src/api/trading";
import { contractHandler, problem, reply } from "./contract";
import { oidcUser } from "./fake-oidc";

export const TENANT_ID = "3f2c1d3e-8a7b-4c1d-9e2f-5a6b7c8d9e0f";
export const USER_ID = "b1c2d3e4-0000-4000-8000-000000000001";
export const OTHER_TENANT_ID = "7d6c5b4a-1f2e-4d3c-8b9a-0e1f2a3b4c5d";
export const INVITE_CODE = "inv-fedcba9876543210";
export const MARKET_ID = "01a26b00-0000-7000-8000-00000000a001";
const CREATED_AT = "2026-11-11T10:00:00Z";

/** Sessions of the four kinds of user the shell tells apart. */
export const traderOidc = () => oidcUser({ sub: USER_ID, roles: ["trader"], organization: [TENANT_ID] });
export const tenantAdminOidc = () => oidcUser({ sub: USER_ID, roles: ["tenant-admin"], organization: [TENANT_ID] });
export const platformAdminOidc = () => oidcUser({ sub: USER_ID, roles: ["platform-admin"] });
export const newcomerOidc = () => oidcUser({ sub: USER_ID });

/** GET /v1/me of a user whose token and database agree; a test overrides what it needs. */
export const me = (overrides: Partial<Me> = {}): Me => ({
  userId: USER_ID,
  tenantId: TENANT_ID,
  role: "trader",
  tenantStatus: "active",
  tokenTenantId: TENANT_ID,
  tokenNeedsRefresh: false,
  identityPending: false,
  ...overrides,
});

export const tenant = (overrides: Partial<Tenant> = {}): Tenant => ({
  id: TENANT_ID,
  name: "Acme Traders",
  slug: "acme-traders",
  status: "active",
  createdBy: USER_ID,
  createdAt: CREATED_AT,
  statusVersion: 0,
  suspendedAt: null,
  suspendedReason: null,
  ...overrides,
});

/** A row of the platform admin's list. */
export const tenantRow = (overrides: Partial<TenantListItem> = {}): TenantListItem => ({ ...tenant(), memberCount: 3, ...overrides });

export const member = (overrides: Partial<Member> = {}): Member => ({ userId: "member-1", role: "trader", joinedAt: CREATED_AT, ...overrides });

export const CHECKOUT_URL = "https://checkout.example.test/session/cs_test_1";

/** A deposit just started: pending, with its payment page. */
export const deposit = (overrides: Partial<Deposit> = {}): Deposit => ({
  id: "0d1e2f3a-4b5c-4d6e-8f70-81920a1b2c3d",
  userId: USER_ID,
  amount: 1250,
  status: "pending",
  checkoutUrl: CHECKOUT_URL,
  failureReason: null,
  expiresAt: "2026-11-11T10:30:00Z",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  completedAt: null,
  ...overrides,
});

/** A withdrawal whose credits trading has taken. */
export const withdrawal = (overrides: Partial<Withdrawal> = {}): Withdrawal => ({
  id: "5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9",
  userId: USER_ID,
  amount: 500,
  status: "debited",
  reason: null,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  completedAt: null,
  ...overrides,
});

const emptyPage = () => reply(200, { items: [], nextCursor: null });

/** 30 credits of YES at the offers 0.61 and 0.62, as the demo's market maker quotes a fresh market. */
export const quote = (overrides: Partial<Quote> = {}): Quote => ({
  marketId: MARKET_ID,
  side: "YES",
  amount: 30,
  sharesMicro: 48_950_000,
  costMicro: 30_000_000,
  averagePriceMicro: 612_870,
  worstPriceMicro: 620_000,
  fills: [
    { priceMicro: 610_000, sharesMicro: 24_590_000, costMicro: 15_000_000 },
    { priceMicro: 620_000, sharesMicro: 24_360_000, costMicro: 15_000_000 },
  ],
  tradeSequence: 0,
  quotedAt: "2026-12-12T10:00:00Z",
  ...overrides,
});

/** That quote, bought: the first trade of the market. */
export const order = (overrides: Partial<Order> = {}): Order => {
  const { quotedAt: _quotedAt, ...priced } = quote();
  return {
    ...priced,
    tradeId: "01a26b00-0000-7000-8000-00000000b001",
    tradeSequence: 1,
    executedAt: "2026-12-12T10:00:01Z",
    balanceMicro: 2_470_000_000,
    position: { marketId: MARKET_ID, yesMicro: 48_950_000, noMicro: 0 },
    ...overrides,
  };
};

/** A portfolio as trading answers it; amounts in micro-units (1 credit or 1 share is 1,000,000). */
export const portfolio = (overrides: Partial<Portfolio> = {}): Portfolio => ({
  balanceMicro: 0,
  withdrawableCredits: 0,
  positions: [],
  recentTrades: [],
  payouts: [],
  fundedMarkets: null,
  ...overrides,
});

/** A buy in the market of the fixtures, as the portfolio lists it. */
export const trade = (overrides: Partial<PortfolioTrade> = {}): PortfolioTrade => ({
  tradeId: "01a26b00-0000-7000-8000-00000000b001",
  marketId: MARKET_ID,
  kind: "buy",
  side: "YES",
  sharesMicro: 48_950_000,
  costMicro: 30_000_000,
  proceedsMicro: null,
  averagePriceMicro: 612_870,
  tradeSequence: 1,
  executedAt: "2026-12-12T10:00:01Z",
  ...overrides,
});

export const payout = (overrides: Partial<Payout> = {}): Payout => ({ marketId: MARKET_ID, kind: "winnings", amountMicro: 48_950_000, outcome: "YES", paidAt: "2026-12-20T12:00:00Z", ...overrides });

/** A market as the markets service answers it: an open one made by the signed-in user unless a test says otherwise. */
export const market = (overrides: Partial<Market> = {}): Market => ({
  id: MARKET_ID,
  tenantId: TENANT_ID,
  question: "Will the ECB cut its interest rates by 31 March 2027?",
  description: "",
  // Far ahead: past its close time an open market takes no buys, and the tests must not depend on the day they run.
  closeTime: "2099-03-31T12:00:00Z",
  startingPrice: 0.5,
  fundingAmount: 1000,
  status: "open",
  outcome: null,
  version: 2,
  createdBy: USER_ID,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  openedAt: CREATED_AT,
  closedAt: null,
  closedBy: null,
  resolvedAt: null,
  resolvedBy: null,
  sharing: { whoMayShare: "members", linkTypes: ["members"] },
  ...overrides,
});

/** The same market as market-data answers it, after two trades. */
export const pricedMarket = (overrides: Partial<PricedMarket> = {}): PricedMarket => {
  const { id, question, closeTime } = market();
  return {
    marketId: id,
    question,
    status: "open",
    closeTime,
    openedAt: CREATED_AT,
    closedAt: null,
    resolvedAt: null,
    outcome: null,
    startingPriceYesMicro: 500_000,
    lastPriceYesMicro: 620_000,
    currentPriceYesMicro: 620_000,
    volumeMicro: 1_250_500_000,
    tradeCount: 2,
    lastTradeSequence: 2,
    lastTradeAt: "2026-11-12T09:30:00Z",
    version: 2,
    ...overrides,
  };
};

/** An hour with one trade, at 0.62. */
export const bucket = (overrides: Partial<Bucket> = {}): Bucket => ({
  start: "2026-11-12T09:00:00Z",
  openYesMicro: 620_000,
  highYesMicro: 620_000,
  lowYesMicro: 620_000,
  closeYesMicro: 620_000,
  volumeMicro: 250_500_000,
  trades: 1,
  ...overrides,
});

/** The hours of the market above: opened at 0.50, a trade in the first hour and one on the next day. */
export const history = (overrides: Partial<History> = {}): History => ({
  marketId: MARKET_ID,
  interval: "1h",
  from: "2026-11-11T10:00:00Z",
  to: "2026-11-12T12:00:00Z",
  previousCloseYesMicro: null,
  buckets: [
    bucket({ start: "2026-11-11T10:00:00Z", openYesMicro: 500_000, highYesMicro: 580_000, lowYesMicro: 500_000, closeYesMicro: 580_000, volumeMicro: 1_000_000_000 }),
    bucket(),
  ],
  nextCursor: null,
  ...overrides,
});

/** The token of a share link; the address it opens is /share#<token>. */
export const SHARE_TOKEN = "s".repeat(43);

/** What a share link for everyone shows of the open market above; a test says what the caller can do next. */
export const sharedMarket = (overrides: Partial<SharedMarket> = {}): SharedMarket => {
  const { id, question, status, closeTime } = market();
  return { linkType: "everyone", market: { id, question, status, closeTime }, organization: { alias: TENANT_ID, name: "Acme Traders" }, next: [], ...overrides };
};

/** A link of the open market above as the list has it: for members, made by the signed-in user, without an end. */
export const shareLink = (overrides: Partial<ShareLink> = {}): ShareLink => ({
  id: "01a26b00-0000-7000-8000-00000000c001",
  marketId: MARKET_ID,
  type: "members",
  status: "active",
  emails: [],
  createdBy: USER_ID,
  createdAt: CREATED_AT,
  expiresAt: null,
  revokedAt: null,
  ...overrides,
});

/** One membership of GET /v1/me/organizations: the session's organization unless a test says otherwise. */
export const organization = (overrides: Partial<MyOrganization> = {}): MyOrganization => ({
  alias: TENANT_ID,
  tenantId: TENANT_ID,
  name: "Acme Traders",
  slug: "acme-traders",
  role: "trader",
  joinedAt: CREATED_AT,
  status: "active",
  ...overrides,
});

/** A second membership, in Globex, as tenant admin. */
export const otherOrganization = (overrides: Partial<MyOrganization> = {}): MyOrganization =>
  organization({ alias: OTHER_TENANT_ID, tenantId: OTHER_TENANT_ID, name: "Globex", slug: "globex", role: "tenant-admin", ...overrides });

export const CORRELATION_ID = "6b1f0c2a-9d3e-4f5a-8b7c-0d1e2f3a4b5c";

/** An entry of the audit log: the signed-in admin opened the market of the fixtures. */
export const auditEntry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  seq: 7,
  eventId: "e7a1c3d5-2b4f-4a6c-9e8d-1f3b5d7a9c0e",
  eventType: "si.chance.markets.MarketOpened.v1",
  source: "/chance/markets",
  subject: MARKET_ID,
  actor: USER_ID,
  occurredAt: CREATED_AT,
  recordedAt: "2026-11-11T10:00:02Z",
  correlationId: CORRELATION_ID,
  causationId: "c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f",
  payload: { marketId: MARKET_ID, tenantId: TENANT_ID, actorId: USER_ID, fundingAmount: 1000 },
  prevHash: "5e".repeat(32),
  hash: "a7".repeat(32),
  ...overrides,
});

/** Calm answers to what the pages read on their own, for tests about something else. */
export const quietHandlers = () => [
  contractHandler("getMe", () => reply(200, me())),
  contractHandler("listTenants", emptyPage),
  contractHandler("listMembers", emptyPage),
  contractHandler("listInvites", emptyPage),
  contractHandler("listMyOrganizations", () => reply(200, { items: [], nextCursor: null, identityPending: false })),
  contractHandler("getPortfolio", () => reply(200, portfolio())),
  contractHandler("getExchangeRates", () => reply(404, problem(404, "Not Found", { code: "exchange_rates_unknown" }))),
  contractHandler("listMarkets", emptyPage),
  contractHandler("market-data:listMarkets", emptyPage),
  contractHandler("market-data:getMarket", () => reply(200, pricedMarket())),
  contractHandler("market-data:getMarketHistory", () => reply(200, history())),
  contractHandler("listAuditEntries", emptyPage),
];
