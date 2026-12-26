import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { createApiClient, REQUEST_LIMIT_MS } from "../src/api/client";
import { ApiError, fallbackProblem, parseRetryAfter, problemFromBody } from "../src/api/errors";
import type { ApiClientOptions } from "../src/api/types";
import { server } from "./support/server";

interface Sent {
  url: string;
  init: RequestInit;
  headers: Headers;
}

/** A fetch that answers with the given responses in turn and keeps what was sent. */
function scripted(...answers: (Response | Error | DOMException)[]) {
  const sent: Sent[] = [];
  const fetchImpl = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    sent.push({ url: input instanceof Request ? input.url : input.toString(), init, headers: new Headers(init.headers) });
    const answer = answers.shift() ?? new Response(null, { status: 204 });
    return answer instanceof Response ? Promise.resolve(answer) : Promise.reject(answer);
  });
  return { sent, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const problemAnswer = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/problem+json", ...headers } });

function clientWith(fetchImpl: typeof fetch, extra: Partial<ApiClientOptions> = {}) {
  let n = 0;
  return createApiClient({ baseUrl: "http://gateway.test", getAccessToken: () => Promise.resolve("token-1"), fetchImpl, newCorrelationId: () => `corr-${++n}`, ...extra });
}

describe("requests", () => {
  it("sends the bearer token and a new correlation id, without cookies and without caching", async () => {
    const { sent, fetchImpl } = scripted(json({ ok: true }), json({ ok: true }));
    const client = clientWith(fetchImpl);

    await expect(client.get("/v1/me")).resolves.toEqual({ ok: true });
    await client.get("/v1/me");

    expect(sent[0]?.url).toBe("http://gateway.test/v1/me");
    expect(sent[0]?.headers.get("Authorization")).toBe("Bearer token-1");
    expect(sent.map((request) => request.headers.get("X-Correlation-Id"))).toEqual(["corr-1", "corr-2"]);
    expect(sent[0]?.init).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store" });
  });

  it("sends no Authorization header without a session", async () => {
    const { sent, fetchImpl } = scripted(json({}));
    await clientWith(fetchImpl, { getAccessToken: () => Promise.resolve(null) }).get("/v1/me");
    expect(sent[0]?.headers.has("Authorization")).toBe(false);
  });

  it("adds the query without empty values, also behind a query the path has", async () => {
    const { sent, fetchImpl } = scripted(json({}), json({}));
    const client = clientWith(fetchImpl);
    await client.get("/v1/audit", { limit: 50, cursor: "", type: null, from: undefined, verified: false });
    await client.get("/v1/audit?type=a", { limit: 5 });
    expect(sent.map((request) => request.url)).toEqual(["http://gateway.test/v1/audit?limit=50&verified=false", "http://gateway.test/v1/audit?type=a&limit=5"]);
  });

  it("sends a JSON body with its idempotency key, and PUT and a POST without a body", async () => {
    const { sent, fetchImpl } = scripted(json({ id: "d-1" }, 201), json({ role: "trader" }), new Response(null, { status: 204 }));
    const client = clientWith(fetchImpl);

    await expect(client.post("/v1/deposits", { amount: 500 }, { idempotencyKey: "key-1" })).resolves.toEqual({ id: "d-1" });
    await client.put("/v1/tenants/t/members/u/role", { role: "trader" });
    await expect(client.post("/v1/tenants/t/reactivate")).resolves.toBeUndefined();

    expect(sent[0]?.headers.get("Idempotency-Key")).toBe("key-1");
    expect(sent[0]?.headers.get("Content-Type")).toBe("application/json");
    expect(sent[0]?.init.body).toBe('{"amount":500}');
    expect(sent[1]?.init.method).toBe("PUT");
    expect(sent[2]?.init).toMatchObject({ method: "POST" });
    expect(sent[2]?.init.body).toBeUndefined();
  });

  it("gives the status and headers of an answer without a body, and the correlation id the server echoed", async () => {
    const { fetchImpl } = scripted(new Response(null, { status: 202, headers: { Location: "/v1/withdrawals/w-1", "X-Correlation-Id": "server-id" } }));
    const answer = await clientWith(fetchImpl).request("/v1/withdrawals", { method: "POST", body: { amount: 1 } });
    expect(answer).toMatchObject({ status: 202, data: undefined, correlationId: "server-id" });
    expect(answer.headers.get("Location")).toBe("/v1/withdrawals/w-1");
  });

  it("takes a base address with a slash at the end, or the same origin", async () => {
    const { sent, fetchImpl } = scripted(json({}), json({}));
    await clientWith(fetchImpl, { baseUrl: "http://gateway.test//" }).get("/v1/me");
    await clientWith(fetchImpl, { baseUrl: "" }).get("/v1/me");
    expect(sent.map((request) => request.url)).toEqual(["http://gateway.test/v1/me", "/v1/me"]);
  });

  it("sends an absolute address as it is, past the base, with the same token", async () => {
    const { sent, fetchImpl } = scripted(json({}), json({}));
    await clientWith(fetchImpl).get("https://export.test/api/audit-export", { format: "csv", type: "" });
    await clientWith(fetchImpl, { baseUrl: "/edge" }).get("HTTP://export.test/api/audit-export");
    expect(sent.map((request) => request.url)).toEqual(["https://export.test/api/audit-export?format=csv", "HTTP://export.test/api/audit-export"]);
    expect(sent[0]?.headers.get("Authorization")).toBe("Bearer token-1");
  });

  it("uses the global fetch when none is given", async () => {
    server.use(http.get("http://gateway.test/v1/me", () => HttpResponse.json({ userId: "u-1" })));
    const client = createApiClient({ baseUrl: "http://gateway.test", getAccessToken: () => Promise.resolve("t") });
    await expect(client.get("/v1/me")).resolves.toEqual({ userId: "u-1" });
  });
});

describe("errors", () => {
  it("turn a problem answer into a typed error with its fields, wait and reference", async () => {
    const body = { type: "urn:chance:problem:validation-failed", title: "Bad Request", status: 400, detail: "The request is invalid", code: "validation_failed", instance: "/v1/tenants", errors: [{ field: "slug", message: "is taken" }, { field: 1 }] };
    const { fetchImpl } = scripted(problemAnswer(body, 400, { "Retry-After": "3", "X-Correlation-Id": "c-9" }));

    const error = (await clientWith(fetchImpl).get("/v1/tenants").catch((caught: unknown) => caught)) as ApiError;

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, title: "Bad Request", detail: "The request is invalid", code: "validation_failed", instance: "/v1/tenants", retryAfterSeconds: 3, correlationId: "c-9" });
    expect(error.fieldErrors).toEqual([{ field: "slug", message: "is taken" }]);
    expect(error.message).toBe("Bad Request: The request is invalid");
    expect(error.isRetryable).toBe(false);
  });

  it("keep the members a problem adds to the standard ones, such as the most a buy can take", async () => {
    const { fetchImpl } = scripted(problemAnswer({ type: "urn:chance:problem:insufficient-liquidity", title: "Conflict", status: 409, code: "insufficient_liquidity", maxAmount: 62 }, 409));
    const error = (await clientWith(fetchImpl).get("/v1/trading/quote").catch((caught: unknown) => caught)) as ApiError;
    expect(error).toMatchObject({ code: "insufficient_liquidity", extensions: { maxAmount: 62 } });
    expect(Object.keys(error.extensions)).toEqual(["maxAmount"]);
    expect(new ApiError({ status: 409, type: "about:blank", title: "Conflict" }).extensions).toEqual({});
  });

  it("word an answer without a problem by its status, never passing the body on", async () => {
    const { fetchImpl } = scripted(new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }), problemAnswer({ title: "Conflict", status: 409 }, 409));
    const client = clientWith(fetchImpl);

    const gateway = (await client.get("/v1/me").catch((caught: unknown) => caught)) as ApiError;
    expect(gateway).toMatchObject({ status: 502, title: "The service is not available", detail: "Try again in a moment.", code: null });
    expect(JSON.stringify(gateway)).not.toContain("html");
    expect(gateway.extensions).toEqual({});

    // A problem without a detail stays without one: the generic words are for answers without a problem only.
    const conflict = (await client.get("/v1/me").catch((caught: unknown) => caught)) as ApiError;
    expect(conflict).toMatchObject({ title: "Conflict", detail: null });
  });

  it("describe a request that got no answer, and let an aborted one through as an abort", async () => {
    const abort = new DOMException("The page left", "AbortError");
    const { fetchImpl } = scripted(new TypeError("Failed to fetch"), abort);
    const client = clientWith(fetchImpl);

    const offline = (await client.get("/v1/me").catch((caught: unknown) => caught)) as ApiError;
    expect(offline).toMatchObject({ status: 0, title: "The server cannot be reached", correlationId: "corr-1" });
    expect(offline.isNetworkError).toBe(true);
    await expect(client.get("/v1/me")).rejects.toBe(abort);
  });

  it("describe an answer that broke off after its status, also when it is JSON", async () => {
    const body = new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) });
    const { fetchImpl } = scripted(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(clientWith(fetchImpl).get("/v1/me")).rejects.toMatchObject({ status: 0, title: "The answer broke off", correlationId: "corr-1" });
  });

  it("refuse a success answer that is no JSON", async () => {
    const { fetchImpl } = scripted(new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } }), new Response("{", { status: 200, headers: { "Content-Type": "application/json" } }), new Response(null, { status: 201 }));
    const client = clientWith(fetchImpl);
    for (const status of [200, 200, 201]) {
      await expect(client.get("/v1/me")).rejects.toMatchObject({ status, outcomeUnknown: true, title: "The server sent an answer the app cannot read" });
    }
  });

  it.each<[string, number, string | null, boolean]>([
    ["no answer", 0, null, true],
    ["a success nobody could read", 200, null, true],
    ["a failure nobody expected", 500, "internal_error", true],
    ["a 500 without a code", 500, null, true],
    ["a gateway that lost the service", 502, null, true],
    ["a gateway that stopped waiting", 504, null, true],
    ["a 503 without a code", 503, null, true],
    ["a database that went away", 503, "database_unavailable", true],
    ["the same withdrawal still under way", 503, "withdrawal_busy", true],
    ["a funding that trading refused", 502, "funding_rejected", false],
    ["trading out of reach", 503, "trading_unavailable", false],
    ["orders switched off", 503, "orders_paused", false],
    ["a conflict", 409, "market_not_open", false],
    ["too many requests", 429, null, false],
  ])("say whether a change may have been made: %s (%i %s)", (_answer, status, code, unknown) => {
    expect(new ApiError({ status, code, type: "about:blank", title: "x" }).outcomeUnknown).toBe(unknown);
  });

  it("mark a 503 and a 429 as worth another try later", () => {
    for (const status of [429, 503]) expect(new ApiError({ status, type: "about:blank", title: "x" }).isRetryable).toBe(true);
  });

  it("mark a gateway without an answer from the service so too, but no other failure", () => {
    for (const status of [502, 504]) expect(new ApiError({ status, type: "about:blank", title: "x" }).isRetryable).toBe(true);
    for (const status of [400, 404, 409, 500, 505]) expect(new ApiError({ status, type: "about:blank", title: "x" }).isRetryable).toBe(false);
  });
});

describe("files", () => {
  /** A body that stops with the given error after its first bytes. */
  const breaking = (error: Error) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("seq,eventId\r\n"));
          controller.error(error);
        },
      }),
      { status: 200, headers: { "Content-Type": "text/csv" } },
    );

  it("hand the body over as it came, with the status, the headers and the echoed correlation id", async () => {
    const csv = "\uFEFFseq,eventId\r\n2,e-2\r\n";
    const { sent, fetchImpl } = scripted(new Response(csv, { status: 200, headers: { "Content-Type": "text/csv", "X-Export-Rows": "1", "X-Correlation-Id": "export-1" } }));

    const answer = await clientWith(fetchImpl).file("https://export.test/api/audit-export", { query: { format: "csv" }, headers: { Accept: "text/csv, application/problem+json" } });

    expect(answer).toMatchObject({ status: 200, correlationId: "export-1" });
    expect(answer.data).toBeInstanceOf(Blob);
    // Byte for byte, the byte order mark included (Blob.text() would drop it).
    expect(Array.from(new Uint8Array(await answer.data.arrayBuffer()))).toEqual(Array.from(new TextEncoder().encode(csv)));
    expect(answer.headers.get("X-Export-Rows")).toBe("1");
    expect(sent[0]?.headers.get("Accept")).toBe("text/csv, application/problem+json");
    expect(sent[0]?.init).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store" });
  });

  it("turn a problem into an ApiError, as every other request does", async () => {
    const { fetchImpl } = scripted(problemAnswer({ title: "Service Unavailable", status: 503, code: "upstream_busy" }, 503, { "Retry-After": "30", "X-Correlation-Id": "export-2" }));
    await expect(clientWith(fetchImpl).file("https://export.test/api/audit-export")).rejects.toMatchObject({ status: 503, code: "upstream_busy", retryAfterSeconds: 30, correlationId: "export-2" });
  });

  it("count a body that breaks off as no answer, and let a cancelled read through as a cancellation", async () => {
    const abort = new DOMException("The page left", "AbortError");
    const { fetchImpl } = scripted(breaking(new TypeError("terminated")), breaking(abort));
    const client = clientWith(fetchImpl);

    const broken = (await client.file("https://export.test/api/audit-export").catch((caught: unknown) => caught)) as ApiError;
    expect(broken).toBeInstanceOf(ApiError);
    expect(broken).toMatchObject({ status: 0, title: "The answer broke off", correlationId: "corr-1" });
    await expect(client.file("https://export.test/api/audit-export")).rejects.toBe(abort);
  });
});

describe("the limit of a request", () => {
  /** A server that takes the request and never answers. */
  const silent = () =>
    vi.fn(
      (_input: RequestInfo | URL, init: RequestInit = {}) =>
        new Promise<Response>((_resolve, reject) => {
          const stop = () => reject(init.signal?.reason as Error);
          if (init.signal?.aborted) stop();
          else init.signal?.addEventListener("abort", stop);
        }),
    ) as unknown as typeof fetch;

  it("ends a request without an answer, and says of a change that it may still go through", async () => {
    const client = clientWith(silent(), { limitMs: 10 });

    const read = (await client.get("/v1/me").catch((caught: unknown) => caught)) as ApiError;
    expect(read).toBeInstanceOf(ApiError);
    expect(read).toMatchObject({ status: 0, title: "The server took too long to answer", detail: "Try again in a moment.", correlationId: "corr-1" });
    expect(read.isNetworkError).toBe(true);
    await expect(client.post("/v1/deposits", { amount: 5 })).rejects.toMatchObject({ status: 0, detail: "It may still go through: look before you send it again." });
    await expect(client.post("/v1/search", { text: "rain" }, { readOnly: true })).rejects.toMatchObject({ status: 0, detail: "Try again in a moment." });
  });

  it("holds for a request the page may cancel as well", async () => {
    const reading = clientWith(silent(), { limitMs: 10 }).get("/v1/me", {}, new AbortController().signal);
    await expect(reading).rejects.toMatchObject({ status: 0, title: "The server took too long to answer" });
  });

  it("covers the body too", async () => {
    const stalled = vi.fn((_input: RequestInfo | URL, init: RequestInit = {}) => {
      const body = new ReadableStream({ start: (controller) => init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason)) });
      return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    const client = clientWith(stalled, { limitMs: 10 });
    await expect(client.get("/v1/me")).rejects.toMatchObject({ status: 0, title: "The server took too long to answer" });
    await expect(client.post("/v1/search", {}, { readOnly: true })).rejects.toMatchObject({ detail: "Try again in a moment." });
    await expect(client.post("/v1/deposits", {})).rejects.toMatchObject({ detail: "It may still go through: look before you send it again." });
  });

  it("leaves a request the page cancels a cancellation", async () => {
    const page = new AbortController();
    const fetchImpl = silent();
    const reading = clientWith(fetchImpl).get("/v1/me", {}, page.signal);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    page.abort();
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
  });

  it("is longer than the gateway's own 30 s, and a request may bring its own", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    const { fetchImpl } = scripted(json({}), json({}));
    const client = clientWith(fetchImpl);
    await client.get("/v1/me");
    await client.file("https://export.test/api/audit-export", { limitMs: 240_000 });
    expect(limit.mock.calls).toEqual([[REQUEST_LIMIT_MS], [240_000]]);
    expect(REQUEST_LIMIT_MS).toBeGreaterThan(30_000);
    limit.mockRestore();
  });
});

describe("a 401", () => {
  const refused = () => problemAnswer({ title: "Unauthorized", status: 401, code: "unauthorized" }, 401);

  it("renews the session once and sends the request again with the new token", async () => {
    const { sent, fetchImpl } = scripted(refused(), json({ ok: true }));
    let token = "old";
    const refreshSession = vi.fn(() => {
      token = "new";
      return Promise.resolve(true);
    });
    const onUnauthorized = vi.fn();

    await expect(clientWith(fetchImpl, { getAccessToken: () => Promise.resolve(token), refreshSession, onUnauthorized }).get("/v1/me")).resolves.toEqual({ ok: true });

    expect(sent.map((request) => request.headers.get("Authorization"))).toEqual(["Bearer old", "Bearer new"]);
    expect(sent.map((request) => request.headers.get("X-Correlation-Id"))).toEqual(["corr-1", "corr-2"]);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it.each([
    ["the renewal fails", [refused()], false],
    ["the new token is refused too", [refused(), refused()], true],
  ])("ends the session when %s", async (_case, answers, renewed) => {
    const { sent, fetchImpl } = scripted(...answers);
    const onUnauthorized = vi.fn();
    await expect(clientWith(fetchImpl, { refreshSession: () => Promise.resolve(renewed), onUnauthorized }).get("/v1/me")).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(answers.length);
  });

  it("is reported as it is without a renewal or a callback", async () => {
    const { fetchImpl } = scripted(refused());
    await expect(clientWith(fetchImpl).get("/v1/me")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });
});

describe("error helpers", () => {
  it("read Retry-After as seconds or as an HTTP date", () => {
    const now = Date.parse("2026-11-11T10:00:00Z");
    expect(parseRetryAfter("7", now)).toBe(7);
    expect(parseRetryAfter(" 7 ", now)).toBe(7);
    expect(parseRetryAfter("Wed, 11 Nov 2026 10:00:30 GMT", now)).toBe(30);
    expect(parseRetryAfter("Wed, 11 Nov 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  it("take only a body with a title as problem details", () => {
    expect(problemFromBody({ title: "Conflict", status: 409, code: "slug_taken", detail: " " })).toEqual({ type: "about:blank", title: "Conflict", status: 409, code: "slug_taken" });
    for (const body of [null, "Conflict", [], { status: 409 }, { title: " " }]) expect(problemFromBody(body), JSON.stringify(body)).toBeNull();
  });

  it("have words for every status", () => {
    for (const status of [0, 400, 401, 403, 404, 409, 418, 429, 500, 502, 503, 504]) {
      const words = fallbackProblem(status);
      expect(words.title.length, String(status)).toBeGreaterThan(0);
      expect(words.detail.length, String(status)).toBeGreaterThan(0);
    }
    expect(fallbackProblem(418).detail).toContain("418");
  });
});
