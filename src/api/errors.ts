import { problemFromGraphql } from "./graphql-problem";
import type { FieldError, ProblemDetails } from "./types";

export interface ApiErrorInit {
  status: number;
  type: string;
  title: string;
  detail?: string | null;
  code?: string | null;
  instance?: string | null;
  fieldErrors?: FieldError[];
  retryAfterSeconds?: number | null;
  correlationId?: string | null;
  extensions?: Readonly<Record<string, unknown>>;
}

/**
 * The codes of a 5xx after which the change may have been made all the same: a failure nobody expected, a database that
 * went away perhaps after the commit, and another request with the same Idempotency-Key that has not ended.
 */
const OPEN_CODES: ReadonlySet<string> = new Set(["internal_error", "database_unavailable", "deposit_busy", "withdrawal_busy"]);

/** The codes of a refusal made before the service looks at the Idempotency-Key, or whether a slug is there already. */
const EARLY_CODES: ReadonlySet<string> = new Set([
  "unauthorized",
  "forbidden",
  "no_tenant",
  "identity_provider_unavailable",
  "tenant_not_ready",
  "overloaded",
  "tenant_busy",
  "tenant_creation_paused",
  "tenant_creation_busy",
]);

/** An answer that is no success, typed. Pages show its title and detail, never the raw body. */
export class ApiError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string | null;
  /** The service's stable problem code, such as slug_taken. */
  readonly code: string | null;
  readonly instance: string | null;
  readonly fieldErrors: FieldError[];
  /** From the Retry-After header; null without one. */
  readonly retryAfterSeconds: number | null;
  readonly correlationId: string | null;
  /** The problem's members beyond RFC 9457's own, such as trading's maxAmount, as sent: their types are not checked. */
  readonly extensions: Readonly<Record<string, unknown>>;

  constructor(init: ApiErrorInit) {
    super(init.detail ? `${init.title}: ${init.detail}` : init.title);
    this.name = "ApiError";
    this.status = init.status;
    this.type = init.type;
    this.title = init.title;
    this.detail = init.detail ?? null;
    this.code = init.code ?? null;
    this.instance = init.instance ?? null;
    this.fieldErrors = init.fieldErrors ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.correlationId = init.correlationId ?? null;
    this.extensions = init.extensions ?? {};
  }

  /** No answer at all: the network is down or the server out of reach. */
  get isNetworkError(): boolean {
    return this.status === 0;
  }

  /** Worth another try later: the service asks for it (503, 429), or the gateway got no answer from it (502, 504). */
  get isRetryable(): boolean {
    return this.status === 429 || (this.status >= 502 && this.status <= 504);
  }

  /**
   * After a request that changes something: it may have gone through all the same. There was no answer, a success nobody
   * could read, or a 5xx that names no refusal (the gateway's have no code). A 4xx, and a 5xx with a code of its own such
   * as markets' 502 funding_rejected, says that nothing was changed.
   */
  get outcomeUnknown(): boolean {
    if (this.status < 400) return true;
    return this.status >= 500 && (this.code === null || OPEN_CODES.has(this.code));
  }

  /**
   * Refused before the service looked for an earlier try under the same Idempotency-Key, by the gateway (no code) or for
   * the session: it says nothing about how that one ended.
   */
  get refusedUnseen(): boolean {
    return this.code === null || EARLY_CODES.has(this.code);
  }
}

/** ApiError.outcomeUnknown for whatever was caught: an error of another kind carries no answer, so nothing is known. */
export const isOutcomeUnknown = (error: unknown): boolean => !(error instanceof ApiError) || error.outcomeUnknown;

/** Seconds from a Retry-After value, which is a number of seconds or an HTTP date; null when missing or unreadable. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text);
  const date = Date.parse(text);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now) / 1000));
}

const STANDARD_MEMBERS = new Set(["type", "title", "status", "detail", "instance", "code", "errors"]);

/** What a problem body holds besides the members every service sends. */
function extensionsOf(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return {};
  return Object.fromEntries(Object.entries(body).filter(([name]) => !STANDARD_MEMBERS.has(name)));
}

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);

/** The problem details of a parsed body, or null for anything else (a proxy's HTML page, a bare string). */
export function problemFromBody(body: unknown): ProblemDetails | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const source = body as Record<string, unknown>;
  const title = textOf(source["title"]);
  if (title === undefined) return null;
  const errors: FieldError[] = [];
  for (const item of Array.isArray(source["errors"]) ? (source["errors"] as unknown[]) : []) {
    const entry = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
    const field = textOf(entry["field"]);
    const message = textOf(entry["message"]);
    if (field !== undefined && message !== undefined) errors.push({ field, message });
  }
  const optional = (name: "detail" | "code" | "instance") => {
    const value = textOf(source[name]);
    return value === undefined ? {} : { [name]: value };
  };
  return {
    type: textOf(source["type"]) ?? "about:blank",
    title,
    status: typeof source["status"] === "number" ? source["status"] : 0,
    ...optional("detail"),
    ...optional("code"),
    ...optional("instance"),
    ...(errors.length > 0 ? { errors } : {}),
  };
}

export const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json/i;

/** The error of a failed answer: from its problem details when it has them, from the status otherwise. */
export async function apiErrorFromResponse(response: Response, correlationId: string): Promise<ApiError> {
  let body: unknown = null;
  try {
    const text = await response.text();
    if (text && JSON_TYPE.test(response.headers.get("Content-Type") ?? "")) body = JSON.parse(text) as unknown;
  } catch {
    body = null;
  }
  const problem = problemFromBody(body) ?? problemFromGraphql(body);
  const fallback = fallbackProblem(response.status);
  return new ApiError({
    status: response.status,
    type: problem?.type ?? "about:blank",
    title: problem?.title ?? fallback.title,
    detail: problem ? problem.detail : fallback.detail,
    code: problem?.code ?? null,
    instance: problem?.instance ?? null,
    fieldErrors: problem?.errors ?? [],
    retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")),
    correlationId,
    extensions: problem ? extensionsOf(body) : {},
  });
}

/** Words for an error answer without problem details (a gateway's error page, a reset connection). */
export function fallbackProblem(status: number): { title: string; detail: string } {
  switch (status) {
    case 0:
      return { title: "The server cannot be reached", detail: "Check your connection and try again." };
    case 400:
      return { title: "The request was not accepted", detail: "Check what you entered and try again." };
    case 401:
      return { title: "You are not signed in", detail: "Your session is not valid. Sign in again." };
    case 403:
      return { title: "Not allowed", detail: "Your role does not allow this." };
    case 404:
      return { title: "Not found", detail: "It does not exist, or it belongs to another tenant." };
    case 409:
      return { title: "Conflict", detail: "It changed in the meantime. Reload and try again." };
    case 429:
      return { title: "Too many requests", detail: "Slow down and try again in a moment." };
    case 502:
    case 503:
    case 504:
      return { title: "The service is not available", detail: "Try again in a moment." };
    default:
      return status >= 500
        ? { title: "Something went wrong on the server", detail: "Try again in a moment." }
        : { title: "The request failed", detail: `The server answered with status ${status}.` };
  }
}
