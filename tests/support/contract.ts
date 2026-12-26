import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { http, HttpResponse } from "msw";
import { parse } from "yaml";

// The copies of the services' OpenAPI files in contracts/ are the truth for every request a page sends and every answer
// the mock API gives. A contractHandler() checks the request before the test's resolver sees it and the answer before
// it leaves; what is wrong is recorded, and tests/setup.ts fails the test on it.

export const API_BASE = "http://gateway.test";

export type SpecName = "tenants" | "payments" | "audit" | "trading" | "markets" | "market-data";

// Parsed YAML, walked by key.
type Json = any;

interface Operation {
  id: string;
  spec: SpecName;
  method: "get" | "post" | "put" | "delete";
  template: string;
  /** JSON pointer of the operation in its file. */
  pointer: string;
  def: Json;
}

const METHODS = ["get", "post", "put", "delete"] as const;
const schemaId = (name: SpecName) => `https://contracts.test/${name}.json`;
const HERE = dirname(fileURLToPath(import.meta.url));

/** The copies kept in this repository. */
export const CONTRACT_FILES: Record<SpecName, string> = {
  tenants: resolvePath(HERE, "../../contracts/tenants.openapi.yaml"),
  payments: resolvePath(HERE, "../../contracts/payments.openapi.yaml"),
  audit: resolvePath(HERE, "../../contracts/audit.openapi.yaml"),
  trading: resolvePath(HERE, "../../contracts/trading.openapi.yaml"),
  markets: resolvePath(HERE, "../../contracts/markets.openapi.yaml"),
  "market-data": resolvePath(HERE, "../../contracts/market-data.openapi.yaml"),
};

const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false });
addFormats(ajv);
ajv.addFormat("int64", true);

const escapePointer = (part: string): string => part.replace(/~/g, "~0").replace(/\//g, "~1");

const documents = new Map<SpecName, Json>();
/** By id, and by "<service>:<id>": markets and market-data both have a listMarkets, and the plain id is the first one's. */
const operations = new Map<string, Operation>();
for (const spec of Object.keys(CONTRACT_FILES) as SpecName[]) {
  const document: Json = parse(readFileSync(CONTRACT_FILES[spec], "utf8"));
  documents.set(spec, document);
  ajv.addSchema({ ...document, $id: schemaId(spec) });
  for (const [template, item] of Object.entries<Json>(document.paths)) {
    for (const method of METHODS) {
      const def = item[method];
      if (!def) continue;
      const found: Operation = { id: def.operationId, spec, method, template, def, pointer: `#/paths/${escapePointer(template)}/${method}` };
      operations.set(`${spec}:${found.id}`, found);
      if (!operations.has(found.id)) operations.set(found.id, found);
    }
  }
}

export function operation(id: string): Operation {
  const found = operations.get(id);
  if (!found) throw new Error(`No operation ${id} in the contracts`);
  return found;
}

/** A node, or what its "$ref" points at in the same file, with its pointer. */
function resolve(spec: SpecName, node: Json, pointer: string): { node: Json; pointer: string } {
  if (typeof node?.$ref !== "string") return { node, pointer };
  const target = node.$ref as string;
  let found: Json = documents.get(spec);
  for (const part of target.slice(2).split("/")) found = found[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  return { node: found, pointer: target };
}

function validateAt(spec: SpecName, pointer: string, value: unknown, label: string): string[] {
  const validate = ajv.getSchema(`${schemaId(spec)}${pointer}`);
  if (!validate) throw new Error(`No schema at ${pointer} in ${spec}`);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error) => {
    const extra = error.params && "additionalProperty" in error.params ? `: ${String(error.params["additionalProperty"])}` : "";
    return `${label}${error.instancePath || " (value)"} ${error.message ?? "is invalid"}${extra}`;
  });
}

const mediaOf = (contentType: string | null): string => (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

function checkBody(spec: SpecName, content: Record<string, Json>, pointer: string, headers: Headers, bodyText: string, label: string): string[] {
  const type = mediaOf(headers.get("Content-Type"));
  if (!(type in content)) return [`${label}: content type ${type || "(none)"} is not in the contract`];
  try {
    return validateAt(spec, `${pointer}/${escapePointer(type)}/schema`, JSON.parse(bodyText), `${label} body`);
  } catch {
    return [`${label}: the body is not JSON`];
  }
}

export interface RequestFacts {
  /** The path parameters as the router decoded them. */
  params: Record<string, string>;
  url: string;
  headers: Headers;
  bodyText: string;
}

/** What is wrong with a request for its operation; empty when nothing. */
export function checkRequest(opOrId: Operation | string, facts: RequestFacts): string[] {
  const op = typeof opOrId === "string" ? operation(opOrId) : opOrId;
  const label = `${op.id} request`;
  const problems: string[] = [];
  const parameters = ((op.def.parameters ?? []) as Json[]).map((raw, index) => resolve(op.spec, raw, `${op.pointer}/parameters/${index}`));

  for (const { node, pointer } of parameters) {
    if (node.in === "path") {
      const value = facts.params[node.name];
      if (value === undefined) problems.push(`${label}: path parameter ${node.name} is missing`);
      else problems.push(...validateAt(op.spec, `${pointer}/schema`, value, `${label} path ${node.name}`));
    } else if (node.in === "header") {
      const value = facts.headers.get(node.name);
      if (value !== null) problems.push(...validateAt(op.spec, `${pointer}/schema`, value, `${label} header ${node.name}`));
      else if (node.required) problems.push(`${label}: header ${node.name} is missing`);
    }
  }

  const search = new URL(facts.url).searchParams;
  for (const name of new Set(search.keys())) {
    const declared = parameters.find(({ node }) => node.in === "query" && node.name === name);
    if (!declared) {
      problems.push(`${label}: query parameter ${name} is not in the contract`);
      continue;
    }
    const raw = search.getAll(name);
    const schema = resolve(op.spec, declared.node.schema, `${declared.pointer}/schema`).node;
    if (schema.type !== "array" && raw.length > 1) {
      problems.push(`${label}: query parameter ${name} is repeated`);
      continue;
    }
    const first = raw[0] ?? "";
    const value = schema.type === "array" ? raw.flatMap((part) => part.split(",")) : schema.type === "integer" && /^-?\d+$/.test(first) ? Number(first) : first;
    problems.push(...validateAt(op.spec, `${declared.pointer}/schema`, value, `${label} query ${name}`));
  }
  for (const { node } of parameters) {
    if (node.in === "query" && node.required && !search.has(node.name)) problems.push(`${label}: query parameter ${node.name} is missing`);
  }

  const secured = (op.def.security ?? documents.get(op.spec).security ?? []) as Json[];
  // An empty requirement among them makes the token optional; one that is sent still has to be a bearer token.
  const optional = secured.some((requirement) => Object.keys(requirement).length === 0) && !facts.headers.has("Authorization");
  if (secured.length > 0 && !optional && !/^Bearer \S+$/.test(facts.headers.get("Authorization") ?? "")) problems.push(`${label}: the bearer token is missing`);
  if (!facts.headers.get("X-Correlation-Id")) problems.push(`${label}: X-Correlation-Id is missing`);

  const body: Json = op.def.requestBody;
  if (!body) {
    if (facts.bodyText !== "") problems.push(`${label}: the contract has no request body`);
  } else if (facts.bodyText === "") {
    if (body.required) problems.push(`${label}: the request body is missing`);
  } else {
    problems.push(...checkBody(op.spec, body.content, `${op.pointer}/requestBody/content`, facts.headers, facts.bodyText, label));
  }
  return problems;
}

export interface ResponseFacts {
  status: number;
  headers: Headers;
  bodyText: string;
}

/** What is wrong with an answer for its operation; empty when nothing. */
export function checkResponse(opOrId: Operation | string, facts: ResponseFacts): string[] {
  const op = typeof opOrId === "string" ? operation(opOrId) : opOrId;
  const label = `${op.id} response ${facts.status}`;
  const declared = (op.def.responses as Record<string, Json>)[String(facts.status)];
  if (!declared) return [`${label}: the status is not in the contract`];
  const { node, pointer } = resolve(op.spec, declared, `${op.pointer}/responses/${facts.status}`);
  const problems: string[] = [];
  if (!node.content) {
    if (facts.bodyText !== "") problems.push(`${label}: the contract has no body here`);
  } else if (facts.bodyText === "") {
    problems.push(`${label}: the body is missing`);
  } else {
    problems.push(...checkBody(op.spec, node.content, `${pointer}/content`, facts.headers, facts.bodyText, label));
  }
  // The headers the contract promises: Retry-After on a 503, the Bearer challenge on a 401, the link to a new resource.
  const promised = Object.keys((node.headers ?? {}) as Record<string, unknown>);
  if (promised.includes("Retry-After") && !/^\d+$/.test(facts.headers.get("Retry-After") ?? "")) problems.push(`${label}: Retry-After (whole seconds) is missing`);
  if (promised.includes("WWW-Authenticate") && !facts.headers.get("WWW-Authenticate")) problems.push(`${label}: WWW-Authenticate is missing`);
  if (promised.includes("Location") && (facts.status === 201 || facts.status === 202) && !facts.headers.get("Location")) problems.push(`${label}: Location is missing`);
  return problems;
}

const violations: string[] = [];

/** For the GraphQL endpoint, which has a schema of its own (graphql.ts). */
export const recordViolations = (found: readonly string[]): void => void violations.push(...found);

/** The violations recorded since the last call; tests/setup.ts fails the test when there are any. */
export function takeViolations(): string[] {
  return violations.splice(0, violations.length);
}

export interface Call {
  params: Record<string, string>;
  query: URLSearchParams;
  /** The parsed JSON body, or undefined. */
  body: any;
  request: Request;
}

/** An answer of the mock API: JSON for a success, application/problem+json for an error. */
export function reply(status: number, body?: unknown, init: { headers?: Record<string, string> } = {}): Response {
  if (body === undefined) return new HttpResponse(null, { status, headers: init.headers ?? {} });
  const type = status >= 400 ? "application/problem+json" : "application/json";
  return new HttpResponse(JSON.stringify(body), { status, headers: { "Content-Type": type, ...init.headers } });
}

interface ProblemExtra {
  code?: string;
  detail?: string;
  /** market-data always names the path. */
  instance?: string;
  errors?: { field: string; message: string }[];
  withdrawalId?: string;
  /** With `next`: what markets adds for a link that is not for the caller. */
  organization?: { name: string | null };
  next?: string[];
}

/** A problem body as the services write it (RFC 9457). */
export function problem(status: number, title: string, extra: ProblemExtra = {}) {
  return { type: `urn:chance:problem:${extra.code ?? "problem"}`.replace(/_/g, "-"), title, status, ...extra };
}

/** 503 with Retry-After, as every service answers while something it needs is away. */
export function unavailable(code: string, seconds = 7): Response {
  return reply(503, problem(503, "Service unavailable", { code, detail: "A dependency does not answer." }), { headers: { "Retry-After": String(seconds) } });
}

/** The same from market-data. */
export function pricesUnavailable(code = "tenant_not_ready", seconds = 7): Response {
  const body = problem(503, "Service Unavailable", { code, detail: "Please try again in a moment", instance: "/v1/market-data/markets" });
  return reply(503, body, { headers: { "Retry-After": String(seconds) } });
}

/** 401 with the Bearer challenge. */
export function unauthorized(): Response {
  return reply(401, problem(401, "Unauthorized", { code: "unauthorized", detail: "The token is not valid." }), { headers: { "WWW-Authenticate": "Bearer" } });
}

/** A mock of one operation. The request is checked before `resolver` sees it, the answer after; both are recorded. */
export function contractHandler(id: string, resolver: (call: Call) => Response | Promise<Response>) {
  const op = operation(id);
  return http[op.method](`${API_BASE}${op.template.replace(/\{(\w+)\}/g, ":$1")}`, async ({ request, params }) => {
    const bodyText = await request.clone().text();
    const decoded = Object.fromEntries(Object.entries(params).map(([key, value]) => [key, decodeURIComponent(String(value))]));
    violations.push(...checkRequest(op, { params: decoded, url: request.url, headers: request.headers, bodyText }));
    const response = await resolver({ params: decoded, query: new URL(request.url).searchParams, body: bodyText === "" ? undefined : JSON.parse(bodyText), request });
    violations.push(...checkResponse(op, { status: response.status, headers: response.headers, bodyText: await response.clone().text() }));
    return response;
  });
}
