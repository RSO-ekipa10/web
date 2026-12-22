import { auditQuery } from "./audit";
import type { AuditFilters } from "./audit";
import type { ApiClient } from "./types";

// The audit-export function (repository audit-export, GET /api/audit-export): the filters of GET /v1/audit and a format,
// the user's own token, and the log as one file or a problem, never part of a file. It refuses any other parameter,
// limit and cursor too: it pages through the log by itself.

export type ExportFormat = "csv" | "jsonl";

// The function gives up by itself after 220 s at the latest, and its platform cuts any request after 230.
const EXPORT_LIMIT_MS = 240_000;

const MEDIA_TYPES: Record<ExportFormat, string> = { csv: "text/csv", jsonl: "application/x-ndjson" };

export interface AuditExport {
  file: Blob;
  /** The name the function gave in Content-Disposition; null when the browser may not read it, or it is no plain name. */
  fileName: string | null;
  /** X-Export-Rows; null when it cannot be read. */
  rows: number | null;
  /**
   * X-Export-Truncated: true when the file stopped at the function's row cap and holds the newest entries only. Another
   * origin's header is hidden unless the function app exposes it, so null means nobody knows, which is not false.
   */
  truncated: boolean | null;
  correlationId: string;
}

const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** The file name of a Content-Disposition value, when it is a plain name with the format's extension. */
export function fileNameOf(disposition: string | null, format: ExportFormat): string | null {
  const name = /filename="([^"]*)"/i.exec(disposition ?? "")?.[1];
  return name !== undefined && PLAIN_NAME.test(name) && name.endsWith(`.${format}`) ? name : null;
}

/**
 * A name in the function's own pattern, audit-<organization>-<UTC day>.<format>, for an answer whose name cannot be read.
 * The function marks a cut file in its name; where that cannot be known, the name says so instead.
 */
export function fallbackFileName(organization: string | null, format: ExportFormat, truncated: boolean | null, now: Date = new Date()): string {
  const who = (organization ?? "").replace(/[^A-Za-z0-9._-]/g, "") || "tenant";
  const mark = truncated === null ? "-unverified" : truncated ? "-truncated" : "";
  return `audit-${who}-${now.toISOString().slice(0, 10)}${mark}.${format}`;
}

function flagOf(value: string | null): boolean | null {
  const text = value?.trim().toLowerCase();
  return text === "true" ? true : text === "false" ? false : null;
}

function countOf(value: string | null): number | null {
  const text = value?.trim() ?? "";
  return /^\d+$/.test(text) ? Number(text) : null;
}

/** Every entry the filters let through, newest first, as one file of the format. */
export async function exportAuditLog(api: ApiClient, url: string, format: ExportFormat, filters: AuditFilters, signal?: AbortSignal): Promise<AuditExport> {
  const answer = await api.file(url, {
    query: { format, ...auditQuery(filters) },
    headers: { Accept: `${MEDIA_TYPES[format]}, application/problem+json` },
    limitMs: EXPORT_LIMIT_MS,
    ...(signal ? { signal } : {}),
  });
  return {
    file: answer.data,
    fileName: fileNameOf(answer.headers.get("Content-Disposition"), format),
    rows: countOf(answer.headers.get("X-Export-Rows")),
    truncated: flagOf(answer.headers.get("X-Export-Truncated")),
    correlationId: answer.correlationId,
  };
}
