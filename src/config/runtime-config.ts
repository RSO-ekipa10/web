import type { AppConfig } from "./types";

/** config.json is missing, unreadable or wrong; the message names the setting. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

// The other services are configured with these, so a file that leaves them out still fits.
const DEFAULT_CLIENT_ID = "web";
const DEFAULT_SUCCESS_PATH = "/deposits/success";
const DEFAULT_CANCEL_PATH = "/deposits/cancelled";

type Settings = Record<string, unknown>;

const invalid = (name: string, rule: string) => new ConfigError(`config.json: "${name}" ${rule}`);

const isSettings = (value: unknown): value is Settings => typeof value === "object" && value !== null && !Array.isArray(value);

const withoutTrailingSlashes = (value: string) => value.replace(/\/+$/, "");

/** One optional text setting; blank counts as left out. */
function text(settings: Settings, name: string): string | undefined {
  const value = settings[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalid(name, "must be a string");
  return value.trim() || undefined;
}

function urlOf(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function absoluteAddress(name: string, value: string): string {
  const protocol = urlOf(value)?.protocol;
  if (protocol !== "http:" && protocol !== "https:") throw invalid(name, "must be an absolute http or https address");
  return withoutTrailingSlashes(value);
}

// The function gets the user's token, so plain http only where it does not leave the machine.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** The audit-export function's address; the page adds the query itself. */
function exportAddress(value: string): string {
  const url = urlOf(value);
  const secure = url?.protocol === "https:" || (url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  // URL drops an empty "?" or "#", so the text is checked, not the parsed search and hash.
  const plain = url !== undefined && url.username === "" && url.password === "" && !/[?#]/.test(value);
  if (!secure || !plain) throw invalid("auditExportUrl", "must be an https address (http only on localhost) without a query, a fragment or a user");
  return withoutTrailingSlashes(value);
}

/** A path of this site: a browser reads "//host" and "/\host" as another origin. */
function sitePath(name: string, value: string): string {
  const local = value.startsWith("/") && !value.startsWith("//") && !value.includes("\\");
  if (!local) throw invalid(name, 'must be a path that starts with a single "/"');
  return value;
}

/** Either a path on this origin or another origin; "" keeps the calls here. */
function apiPrefix(value: string | undefined): string {
  if (value === undefined) return "";
  return value.startsWith("/") ? withoutTrailingSlashes(sitePath("apiBase", value)) : absoluteAddress("apiBase", value);
}

export function parseConfig(raw: unknown): AppConfig {
  if (!isSettings(raw)) throw new ConfigError("config.json must hold one JSON object");

  const issuer = text(raw, "issuer");
  if (issuer === undefined) throw invalid("issuer", "is required");
  const auditExportUrl = text(raw, "auditExportUrl");

  return {
    issuer: absoluteAddress("issuer", issuer),
    clientId: text(raw, "clientId") ?? DEFAULT_CLIENT_ID,
    apiBase: apiPrefix(text(raw, "apiBase")),
    depositSuccessPath: sitePath("depositSuccessPath", text(raw, "depositSuccessPath") ?? DEFAULT_SUCCESS_PATH),
    depositCancelPath: sitePath("depositCancelPath", text(raw, "depositCancelPath") ?? DEFAULT_CANCEL_PATH),
    ...(auditExportUrl === undefined ? {} : { auditExportUrl: exportAddress(auditExportUrl) }),
  };
}

// Nothing shows but "Loading..." until the file is here.
const CONFIG_LIMIT_MS = 10_000;

/**
 * Fetches and checks the file. "no-store" so an edited ConfigMap reaches the next page load.
 * The default looks fetch up at call time, which lets a test stub the global.
 */
export async function loadConfig(fetchImpl: typeof fetch = (...args) => fetch(...args), url = "/config.json", limitMs = CONFIG_LIMIT_MS): Promise<AppConfig> {
  const response = await fetchImpl(url, { cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(limitMs) }).catch(() => {
    throw new ConfigError("config.json could not be loaded: the server did not answer");
  });
  if (!response.ok) throw new ConfigError(`config.json could not be loaded: HTTP ${response.status}`);

  const body: unknown = await response.json().catch((error: unknown) => {
    throw new ConfigError(error instanceof SyntaxError ? "config.json is not valid JSON" : "config.json could not be loaded: the answer broke off");
  });
  return parseConfig(body);
}
