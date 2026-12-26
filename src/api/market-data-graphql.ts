import { ApiError } from "./errors";
import { problemOf } from "./graphql-problem";
import type { GraphqlError } from "./graphql-problem";
import { PRICES_LIMIT_MS } from "./market-data";
import type { Bucket, HistoryInterval, PricedMarket, PricedStatus } from "./market-data";
import type { ApiClient, ApiResponse, Page } from "./types";

// The market overview asks market-data's GraphQL endpoint, which answers for a page of markets what REST answers for one
// at a time. Two fixed queries need no GraphQL library. contracts/market-data.graphql is the truth.

const GRAPHQL_PATH = "/v1/market-data/graphql";

/** market-data refuses a query that costs too much or reads more than 20 times: ten histories of a day fit in one. */
export const OVERVIEW_PAGE = 10;

export type OverviewMarket = Pick<PricedMarket, "marketId" | "question" | "status" | "closeTime" | "outcome" | "currentPriceYesMicro">;

/** What a line of the price needs of a history. */
export interface PriceSteps {
  interval: HistoryInterval;
  from: string;
  to: string;
  /** The last price before the range; null when the market opened within it. */
  previousCloseYesMicro: number | null;
  buckets: Pick<Bucket, "start" | "openYesMicro" | "closeYesMicro">[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The spans the overview offers, each in intervals small enough for a line and few enough for the cost of the query. */
const PERIODS = {
  "24h": { span: 24 * HOUR, interval: "15m", name: "FIFTEEN_MINUTES", width: 15 * MINUTE },
  "7d": { span: 7 * 24 * HOUR, interval: "4h", name: "FOUR_HOURS", width: 4 * HOUR },
} as const;
export type Period = keyof typeof PERIODS;

interface Answer {
  data?: Record<string, unknown> | null;
  errors?: GraphqlError[];
}

/** A field that failed is null, with its reason in `errors`; the rest of the answer holds. */
function failureOf({ data, correlationId }: ApiResponse<Answer>, field: string): ApiError {
  const error = data.errors?.find(({ path }) => path?.[0] === field) ?? { message: "Try again in a moment." };
  return new ApiError({ ...problemOf(error), retryAfterSeconds: error.extensions?.retryAfterSeconds ?? null, correlationId });
}

const ask = (api: ApiClient, query: string, variables: Record<string, unknown>, signal: AbortSignal): Promise<ApiResponse<Answer>> =>
  api.request<Answer>(GRAPHQL_PATH, { method: "POST", body: { query, variables }, readOnly: true, limitMs: PRICES_LIMIT_MS, signal });

const MARKETS = `query Markets($first: Int!, $after: String) {
  markets(first: $first, after: $after) {
    items { marketId question status closeTime outcome currentPriceYesMicro }
    pageInfo { endCursor }
  }
}`;

/** One page of the markets that have opened, newest first. */
export async function listOverviewMarkets(api: ApiClient, cursor: string | null, signal: AbortSignal): Promise<Page<OverviewMarket>> {
  const answer = await ask(api, MARKETS, { first: OVERVIEW_PAGE, after: cursor }, signal);
  const page = answer.data.data?.["markets"] as { items: (Omit<OverviewMarket, "status"> & { status: Uppercase<PricedStatus> })[]; pageInfo: { endCursor: string | null } } | null | undefined;
  if (!page) throw failureOf(answer, "markets");
  return { items: page.items.map((market) => ({ ...market, status: market.status.toLowerCase() as PricedStatus })), nextCursor: page.pageInfo.endCursor };
}

/** The histories of at most a page of markets in one query, each under an alias of its own. */
function historiesQuery(count: number): string {
  const indexes = Array.from({ length: count }, (_, index) => index);
  return `query Histories($interval: HistoryInterval!, $from: DateTime!, $first: Int!, ${indexes.map((index) => `$id${index}: ID!`).join(", ")}) {
  ${indexes.map((index) => `h${index}: history(marketId: $id${index}, interval: $interval, from: $from, first: $first) { ...Steps }`).join("\n  ")}
}
fragment Steps on PriceHistory { from to previousCloseYesMicro buckets { start openYesMicro closeYesMicro } }`;
}

/** How the price of each market moved in the period up to now, in the order of the ids; an ApiError where that failed. */
export async function readPriceSteps(api: ApiClient, marketIds: readonly string[], period: Period, signal: AbortSignal): Promise<(PriceSteps | ApiError)[]> {
  if (marketIds.length === 0) return [];
  const { span, interval, name, width } = PERIODS[period];
  // The service rounds the start down as well; done here, it is known how many intervals the range can touch.
  const from = new Date(Math.floor((Date.now() - span) / width) * width).toISOString();
  // One for the interval under way, and one to spare for a clock here that is a little behind the service's.
  const first = span / width + 2;
  const ids = Object.fromEntries(marketIds.map((id, index) => [`id${index}`, id]));
  const answer = await ask(api, historiesQuery(marketIds.length), { interval: name, from, first, ...ids }, signal);
  return marketIds.map((_, index) => {
    const history = answer.data.data?.[`h${index}`] as Omit<PriceSteps, "interval"> | null | undefined;
    return history ? { interval, ...history } : failureOf(answer, `h${index}`);
  });
}
