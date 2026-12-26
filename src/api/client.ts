import { randomId } from "../lib/ids";
import { ApiError, JSON_TYPE, apiErrorFromResponse, fallbackProblem } from "./errors";
import type { ApiClient, ApiClientOptions, ApiResponse, QueryValue, RequestOptions } from "./types";

// The audit-export function has its own origin; its address goes out without the base in front.
const ABSOLUTE = /^https?:\/\//i;

function addressOf(base: string, path: string, query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(name, String(value));
  }
  const target = ABSOLUTE.test(path) ? path : `${base}${path}`;
  const text = params.toString();
  return text === "" ? target : `${target}${target.includes("?") ? "&" : "?"}${text}`;
}

/** Longer than the 30 s after which the gateway answers for a silent service: only a connection that hangs gets here. */
export const REQUEST_LIMIT_MS = 35_000;

const isNamed = (error: unknown, name: string): boolean => typeof error === "object" && error !== null && (error as { name?: unknown }).name === name;

/** A request the page cancelled (it left, or a newer request took its place) is no failure; callers ignore it. */
const isAbort = (error: unknown): boolean => isNamed(error, "AbortError");

/** The method that says what a request does: a read by POST counts as a GET. */
const effectOf = ({ method = "GET", readOnly = false }: RequestOptions): string => (readOnly ? "GET" : method);

/** The error of a request that got no whole answer; `otherwise` is for any reason but the limit. */
function unanswered(error: unknown, correlationId: string, method: string, otherwise: { title: string; detail: string }): ApiError {
  const late = {
    title: "The server took too long to answer",
    detail: method === "GET" ? "Try again in a moment." : "It may still go through: look before you send it again.",
  };
  return new ApiError({ status: 0, type: "about:blank", correlationId, ...(isNamed(error, "TimeoutError") ? late : otherwise) });
}

const BROKE_OFF = { title: "The answer broke off", detail: "The connection ended before the whole answer arrived. Try again in a moment." };

/**
 * How the app talks to the services: through the gateway on the same origin, with the access token as a Bearer header
 * and a new X-Correlation-Id per request. An answer that is no success becomes an ApiError from its RFC 9457 problem
 * (or from the status when there is none); a 401 renews the session once and sends the request again.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const newCorrelationId = options.newCorrelationId ?? randomId;
  const base = options.baseUrl.replace(/\/+$/, "");

  async function send(path: string, request: RequestOptions, token: string | null, correlationId: string): Promise<Response> {
    const headers: Record<string, string> = { Accept: "application/json, application/problem+json", "X-Correlation-Id": correlationId, ...request.headers };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (request.idempotencyKey) headers["Idempotency-Key"] = request.idempotencyKey;
    const hasBody = request.body !== undefined;
    const limit = AbortSignal.timeout(request.limitMs ?? options.limitMs ?? REQUEST_LIMIT_MS);
    if (hasBody) headers["Content-Type"] = "application/json";
    try {
      return await fetchImpl(addressOf(base, path, request.query), {
        method: request.method ?? "GET",
        headers,
        ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
        // The token is the credential: no cookie on an API call, and no answer kept in a cache.
        credentials: "omit",
        cache: "no-store",
        signal: request.signal ? AbortSignal.any([request.signal, limit]) : limit,
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw unanswered(error, correlationId, effectOf(request), fallbackProblem(0));
    }
  }

  /** The body; the limit and a broken connection can still end it after the status arrived. */
  async function bodyOf<B>(read: () => Promise<B>, correlationId: string, method: string): Promise<B> {
    try {
      return await read();
    } catch (error) {
      if (isAbort(error)) throw error;
      throw unanswered(error, correlationId, method, BROKE_OFF);
    }
  }

  async function dataOf<T>(response: Response, correlationId: string, method: string): Promise<T> {
    if (response.status === 204 || response.status === 205) return undefined as T;
    const text = await bodyOf(() => response.text(), correlationId, method);
    // A 202 may only point at where to look; a 200 or 201 without a body has lost it.
    if (text === "" && response.status !== 200 && response.status !== 201) return undefined as T;
    if (JSON_TYPE.test(response.headers.get("Content-Type") ?? "")) {
      try {
        return JSON.parse(text) as T;
      } catch {
        // An answer that says JSON and is none, or is empty: the error below.
      }
    }
    throw new ApiError({ status: response.status, type: "about:blank", title: "The server sent an answer the app cannot read", detail: "Try again in a moment.", correlationId });
  }

  /** A successful answer, after one renewal of the session on a 401; anything else throws its ApiError. */
  async function exchange(path: string, request: RequestOptions): Promise<{ response: Response; correlationId: string }> {
    let sent = newCorrelationId();
    let response = await send(path, request, await options.getAccessToken(), sent);
    if (response.status === 401 && options.refreshSession && (await options.refreshSession())) {
      sent = newCorrelationId();
      response = await send(path, request, await options.getAccessToken(), sent);
    }
    const correlationId = response.headers.get("X-Correlation-Id") ?? sent;
    if (!response.ok) {
      if (response.status === 401) options.onUnauthorized?.();
      throw await apiErrorFromResponse(response, correlationId);
    }
    return { response, correlationId };
  }

  async function request<T>(path: string, request: RequestOptions = {}): Promise<ApiResponse<T>> {
    const { response, correlationId } = await exchange(path, request);
    return { status: response.status, data: await dataOf<T>(response, correlationId, effectOf(request)), headers: response.headers, correlationId };
  }

  async function file(path: string, request: RequestOptions = {}): Promise<ApiResponse<Blob>> {
    const { response, correlationId } = await exchange(path, request);
    // Half a file is no file.
    return { status: response.status, data: await bodyOf(() => response.blob(), correlationId, effectOf(request)), headers: response.headers, correlationId };
  }

  return {
    request,
    file,
    get: async <T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal) =>
      (await request<T>(path, { method: "GET", ...(query ? { query } : {}), ...(signal ? { signal } : {}) })).data,
    post: async <T>(path: string, body?: unknown, extra: Omit<RequestOptions, "method" | "body"> = {}) =>
      (await request<T>(path, { ...extra, method: "POST", ...(body === undefined ? {} : { body }) })).data,
    put: async <T>(path: string, body?: unknown, extra: Omit<RequestOptions, "method" | "body"> = {}) =>
      (await request<T>(path, { ...extra, method: "PUT", ...(body === undefined ? {} : { body }) })).data,
  };
}
