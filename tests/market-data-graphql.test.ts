import { parse } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "../src/api/client";
import { ApiError } from "../src/api/errors";
import { listOverviewMarkets, readPriceSteps } from "../src/api/market-data-graphql";
import { API_BASE } from "./support/contract";
import { MARKET_ID, pricedMarket } from "./support/fixtures";
import { checkQuery, fieldError, graphqlHandler, measure, refusal } from "./support/graphql";
import { server } from "./support/server";

const OTHER_ID = "01a26b00-0000-7000-8000-00000000a002";
const api = createApiClient({ baseUrl: API_BASE, getAccessToken: () => Promise.resolve("token"), newCorrelationId: () => "c-1" });
const { signal } = new AbortController();
const steps = (marketId: string) => ({
  marketId,
  interval: "FIFTEEN_MINUTES",
  from: "2026-12-25T11:45:00.000Z",
  to: "2026-12-26T12:01:00.000Z",
  previousCloseYesMicro: 500_000,
  buckets: [{ start: "2026-12-26T09:00:00.000Z", openYesMicro: 500_000, closeYesMicro: 620_000 }],
});

describe("a page of the overview's markets", () => {
  it("has ten, with the status as the other pages know it, and goes on from the cursor", async () => {
    const asked: unknown[] = [];
    server.use(
      graphqlHandler({
        markets: ({ first, after }) => {
          asked.push([first, after]);
          return { items: [{ ...pricedMarket(), status: "OPEN" }], pageInfo: { hasNextPage: true, endCursor: "next" } };
        },
      }),
    );
    const page = await listOverviewMarkets(api, null, signal);
    expect(page.nextCursor).toBe("next");
    expect(page.items).toEqual([expect.objectContaining({ marketId: MARKET_ID, status: "open", currentPriceYesMicro: 620_000 })]);
    await listOverviewMarkets(api, "next", signal);
    expect(asked).toEqual([[10, null], [10, "next"]]);
  });

  it("fails with the words, the code and the wait of its error", async () => {
    server.use(
      graphqlHandler({
        markets: () => {
          throw fieldError("The data cannot be read just now", { code: "database_unavailable", status: 503, retryAfterSeconds: 5 });
        },
      }),
    );
    await expect(listOverviewMarkets(api, null, signal)).rejects.toMatchObject({ status: 503, code: "database_unavailable", detail: "The data cannot be read just now", retryAfterSeconds: 5, correlationId: "c-1" });
  });

  it("fails alike when the request is refused as a whole", async () => {
    server.use(graphqlHandler(() => refusal(503, "tenant_not_ready", "This tenant is still being set up here", { "Retry-After": "7" })));
    await expect(listOverviewMarkets(api, null, signal)).rejects.toMatchObject({ status: 503, code: "tenant_not_ready", detail: "This tenant is still being set up here", retryAfterSeconds: 7 });
  });
});

describe("a query without an answer", () => {
  it("ends after the 5 s of every price read, and does not warn that it may still go through", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("late", "TimeoutError")));
    const late = { status: 0, title: "The server took too long to answer", detail: "Try again in a moment." };
    await expect(listOverviewMarkets(api, null, signal)).rejects.toMatchObject(late);
    await expect(readPriceSteps(api, [MARKET_ID], "24h", signal)).rejects.toMatchObject(late);
    expect(limit.mock.calls).toEqual([[5000], [5000]]);
    limit.mockRestore();
  });
});

describe("the price steps of a page", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T12:01:00Z") }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["24h", "FIFTEEN_MINUTES", "2026-12-25T12:00:00.000Z", 98, "15m"],
    ["7d", "FOUR_HOURS", "2026-12-19T12:00:00.000Z", 44, "4h"],
  ] as const)("of %s come in one query, from the start of an interval on, in the order asked", async (period, interval, from, first, read) => {
    const asked: unknown[] = [];
    server.use(
      graphqlHandler({
        history: (args) => {
          asked.push({ ...args });
          return steps(args.marketId);
        },
      }),
    );
    const found = await readPriceSteps(api, [MARKET_ID, OTHER_ID], period, signal);
    expect(asked).toEqual([
      { marketId: MARKET_ID, interval, from, first },
      { marketId: OTHER_ID, interval, from, first },
    ]);
    expect(found).toHaveLength(2);
    expect(found[0]).toEqual({ interval: read, from: steps("").from, to: steps("").to, previousCloseYesMicro: 500_000, buckets: steps("").buckets });
  });

  it("stay within market-data's limits for a full page", async () => {
    let requests = 0;
    server.use(
      graphqlHandler({
        history: ({ marketId }) => {
          requests += 1;
          return steps(marketId);
        },
      }),
    );
    // The endpoint of the tests fails a query over a limit.
    const ids = Array.from({ length: 10 }, (_, index) => `01a26b00-0000-7000-8000-00000000c00${index}`);
    expect(await readPriceSteps(api, ids, "24h", signal)).toHaveLength(10);
    expect(requests).toBe(10);
  });

  it("fail for one market without taking the others along", async () => {
    server.use(
      graphqlHandler({
        history: ({ marketId }) => {
          if (marketId === OTHER_ID) throw fieldError("There is no such market", { code: "not_found", status: 404 });
          return steps(marketId);
        },
      }),
    );
    const [first, second] = await readPriceSteps(api, [MARKET_ID, OTHER_ID], "24h", signal);
    expect(first).toMatchObject({ previousCloseYesMicro: 500_000 });
    expect(second).toBeInstanceOf(ApiError);
    expect(second).toMatchObject({ code: "not_found", detail: "There is no such market" });
  });

  it("ask nothing for no markets", async () => {
    expect(await readPriceSteps(api, [], "24h", signal)).toEqual([]);
  });
});

describe("the endpoint of the tests", () => {
  it("counts a query as market-data does", () => {
    // 21 for each read, 98 rows of a bucket with its 3 fields, and the 3 fields beside them: 10 * (21 + 3 + 98 * 4).
    const histories = Array.from({ length: 10 }, (_, index) => `h${index}: history(marketId: "m", first: 98) { ...S }`).join(" ");
    expect(measure(parse(`{ ${histories} } fragment S on PriceHistory { from to previousCloseYesMicro buckets { start openYesMicro closeYesMicro } }`), {})).toEqual({ depth: 3, cost: 4160, reads: 10, selections: 27 });
  });

  it.each([
    ["a field the schema lacks", "{ markets { items { price } } }", /Cannot query field "price"/],
    ["too many reads", `{ ${Array.from({ length: 21 }, (_, index) => `m${index}: market(id: "m") { marketId }`).join(" ")} }`, /reads 21 is over 20/],
    ["too high a cost", "{ markets(first: 100) { items { history(first: 100) { buckets { start } } } } }", /cost \d+ is over 5000/],
  ])("refuses %s", (_what, query, expected) => {
    expect(checkQuery(query, {}).join("\n")).toMatch(expected);
  });
});
