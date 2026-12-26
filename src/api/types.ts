/** One invalid field of a 400 answer. */
export interface FieldError {
  field: string;
  message: string;
}

/** RFC 9457 problem details: what every service sends with Content-Type application/problem+json. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code?: string;
  instance?: string;
  errors?: FieldError[];
}

/** One page of a list; nextCursor is null on the last one. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Appended to the address; null, undefined and empty values are left out. */
  query?: Record<string, QueryValue>;
  /** Sent as JSON. */
  body?: unknown;
  /** The Idempotency-Key header of deposits and withdrawals: one per attempt, from newIdempotencyKey(). */
  idempotencyKey?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** For a POST that changes nothing: without an answer it is worded like a GET. */
  readOnly?: boolean;
  /** How long the whole answer may take; REQUEST_LIMIT_MS otherwise. */
  limitMs?: number;
}

export interface ApiResponse<T> {
  status: number;
  /** The parsed JSON body, undefined for an answer without one (204, a 202 without a body); file() gives the Blob. */
  data: T;
  headers: Headers;
  /** The request's X-Correlation-Id, as the service echoed it or as it was sent. */
  correlationId: string;
}

export interface ApiClient {
  /** The whole answer, for a caller that needs its status or headers (the Location of a 202). */
  request: <T>(path: string, options?: RequestOptions) => Promise<ApiResponse<T>>;
  /** The same for an answer that is a file, not JSON: its body as it came. Give the Accept header in the options. */
  file: (path: string, options?: RequestOptions) => Promise<ApiResponse<Blob>>;
  get: <T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal) => Promise<T>;
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) => Promise<T>;
  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) => Promise<T>;
}

export interface ApiClientOptions {
  /** Put in front of every path but an absolute one: "" for the same origin (the gateway), or an absolute address. */
  baseUrl: string;
  /** The current access token, null without a session. */
  getAccessToken: () => Promise<string | null>;
  /** Asked once after a 401; true means a new token is there and the request is sent again. */
  refreshSession?: () => Promise<boolean>;
  /** A 401 that the refresh did not cure: the session is over. */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
  newCorrelationId?: () => string;
  /** For the requests that bring no limit of their own. */
  limitMs?: number;
}
