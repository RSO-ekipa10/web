import type { ApiClient, Page, QueryValue } from "./types";

// What the web app asks the audit service. contracts/audit.openapi.yaml is the truth.

/** One business event as audit recorded it. It holds ids only: the events carry no names and no e-mail addresses. */
export interface AuditEntry {
  /** The entry's number in the log of its tenant: 1, 2, 3 without a gap. */
  seq: number;
  /** However often the broker delivered the event, it is one entry. */
  eventId: string;
  /** "si.chance.markets.MarketOpened.v1"; a type audit has never seen is recorded like any other. */
  eventType: string;
  /** The service that published it: "/chance/markets". */
  source: string;
  /** The id the event is about: a market, deposit, withdrawal, user or the tenant. */
  subject: string;
  /** Who caused it, where the event says so. */
  actor: string | null;
  occurredAt: string;
  /** When audit stored it. */
  recordedAt: string;
  /** The same in every event of one business operation, across the services. */
  correlationId: string | null;
  /** The request that caused the event. */
  causationId: string | null;
  /** The event's data as it arrived: any JSON value. */
  payload: unknown;
  /** The hash of the entry before; 64 zeros in the first. */
  prevHash: string;
  hash: string;
}

/** What the list is narrowed to. Every filter given applies; none gives the whole log. */
export interface AuditFilters {
  /** Exact event types; an entry of any of them matches. */
  types: string[];
  /** Occurred at this instant or later (RFC 3339 with a zone). */
  from: string | null;
  /** Occurred at this instant or earlier. */
  to: string | null;
  correlationId: string | null;
  actor: string | null;
  subject: string | null;
}

export const NO_FILTERS: AuditFilters = { types: [], from: null, to: null, correlationId: null, actor: null, subject: null };

/** Whether any filter is set. */
export function narrows(filters: AuditFilters): boolean {
  const { types, ...rest } = filters;
  return types.length > 0 || Object.values(rest).some((value) => value !== null);
}

// The contract's limits, checked by the form before anything is sent.
export const AUDIT_TYPES_MAX = 20;
/** An event type, a correlation id, an actor and a subject alike. */
export const AUDIT_TEXT_MAX = 255;

/** The filters as the query of GET /v1/audit; the client leaves out what is empty. */
export function auditQuery(filters: AuditFilters): Record<string, QueryValue> {
  // Several types go into one parameter, separated by commas.
  return { type: filters.types.join(","), from: filters.from, to: filters.to, correlationId: filters.correlationId, actor: filters.actor, subject: filters.subject };
}

/**
 * Newest first, 50 per page unless asked otherwise. The cursor is a place in the log, so entries written while someone
 * pages do not shift the older pages.
 */
export const listAuditEntries = (api: ApiClient, filters: AuditFilters, cursor: string | null, signal?: AbortSignal): Promise<Page<AuditEntry>> =>
  api.get<Page<AuditEntry>>("/v1/audit", { ...auditQuery(filters), cursor }, signal);

/** What recomputing the hash chain found. */
export interface VerifyResult {
  /** No entry is wrong; a log without entries holds too. */
  valid: boolean;
  /** How many entries this piece of the check read, those after a wrong one too. */
  entries: number;
  /** The number of the first wrong entry; after a removed one, the entry that follows the gap. */
  brokenAtSeq: number | null;
  /** Where the log goes on behind this piece; null at its end. */
  next: VerifyFrom | null;
}

/** The entry a piece of the check starts after, with the hash it had. */
export interface VerifyFrom {
  after: number;
  hash: string;
}

/**
 * Audit reads every entry of the tenant again: the numbers without a gap, each entry naming the hash of the one before,
 * each hash that of its entry. One request reads a limited number of them, and the whole log holds when every piece does.
 * It runs one check of a tenant at a time and only a few in all; one more gets 503 verify_busy with the wait. A check
 * ends when its caller hangs up.
 */
export const verifyAuditChain = (api: ApiClient, from: VerifyFrom | null, signal?: AbortSignal): Promise<VerifyResult> =>
  api.get<VerifyResult>("/v1/audit/verify", from ? { after: from.after, hash: from.hash } : undefined, signal);
