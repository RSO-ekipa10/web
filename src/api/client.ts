import { randomId } from "../lib/ids";
import { ApiError, JSON_TYPE, apiErrorFromResponse, fallbackProblem } from "./errors";
import type { ApiClient, ApiClientOptions, ApiResponse, QueryValue, RequestOptions } from "./types";

function addressOf(base: string, path: string, query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(name, String(value));
  }
  const text = params.toString();
  return text === "" ? `${base}${path}` : `${base}${path}${path.includes("?") ? "&" : "?"}${text}`;
}

/** A request the page cancelled (it left, or a newer request took its place) is no failure; callers ignore it. */
const isAbort = (error: unknown): boolean => typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";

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
    if (hasBody) headers["Content-Type"] = "application/json";
    try {
      return await fetchImpl(addressOf(base, path, request.query), {
        method: request.method ?? "GET",
        headers,
        ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
        // The token is the credential: no cookie on an API call, and no answer kept in a cache (INF-02).
        credentials: "omit",
        cache: "no-store",
        ...(request.signal ? { signal: request.signal } : {}),
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      const { title, detail } = fallbackProblem(0);
      throw new ApiError({ status: 0, type: "about:blank", title, detail, correlationId });
    }
  }

  async function dataOf<T>(response: Response, correlationId: string): Promise<T> {
    if (response.status === 204 || response.status === 205) return undefined as T;
    const text = await response.text();
    if (text === "") return undefined as T;
    if (JSON_TYPE.test(response.headers.get("Content-Type") ?? "")) {
      try {
        return JSON.parse(text) as T;
      } catch {
        // An answer that says JSON and is none: the error below.
      }
    }
    throw new ApiError({ status: response.status, type: "about:blank", title: "The server sent an answer the app cannot read", detail: "Try again in a moment.", correlationId });
  }

  async function request<T>(path: string, request: RequestOptions = {}): Promise<ApiResponse<T>> {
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
    return { status: response.status, data: await dataOf<T>(response, correlationId), headers: response.headers, correlationId };
  }

  return {
    request,
    get: async <T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal) =>
      (await request<T>(path, { method: "GET", ...(query ? { query } : {}), ...(signal ? { signal } : {}) })).data,
    post: async <T>(path: string, body?: unknown, extra: Omit<RequestOptions, "method" | "body"> = {}) =>
      (await request<T>(path, { ...extra, method: "POST", ...(body === undefined ? {} : { body }) })).data,
    put: async <T>(path: string, body?: unknown, extra: Omit<RequestOptions, "method" | "body"> = {}) =>
      (await request<T>(path, { ...extra, method: "PUT", ...(body === undefined ? {} : { body }) })).data,
  };
}
