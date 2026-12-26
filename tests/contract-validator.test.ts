import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACT_FILES, checkRequest, checkResponse, operation } from "./support/contract";
import type { SpecName } from "./support/contract";
import { GRAPHQL_SCHEMA_FILE } from "./support/graphql";

const BEARER = { Authorization: "Bearer t", "X-Correlation-Id": "c-1" };

function request(url: string, { headers = BEARER, body, params = {} }: { headers?: Record<string, string>; body?: unknown; params?: Record<string, string> } = {}) {
  const all = new Headers(headers);
  if (body !== undefined) all.set("Content-Type", "application/json");
  return { url: `http://gateway.test${url}`, params, headers: all, bodyText: body === undefined ? "" : JSON.stringify(body) };
}

function answer(status: number, body?: unknown, headers: Record<string, string> = {}) {
  const type = status >= 400 ? "application/problem+json" : "application/json";
  return { status, headers: new Headers(body === undefined ? headers : { "Content-Type": type, ...headers }), bodyText: body === undefined ? "" : JSON.stringify(body) };
}

const TENANT = "0193f1c2-7a4e-7c3b-9d51-2f6a8b0c4e11";
const PROBLEM = { type: "about:blank", title: "Service unavailable", status: 503, code: "provider_unavailable" };

describe("requests the contracts allow", () => {
  it("pass: a deposit, a page of tenants, a member list, an audit query with a list filter, a join", () => {
    expect(checkRequest("createDeposit", request("/v1/deposits", { headers: { ...BEARER, "Idempotency-Key": "k-1" }, body: { amount: 500 } }))).toEqual([]);
    expect(checkRequest("listTenants", request("/v1/tenants?limit=20"))).toEqual([]);
    expect(checkRequest("listMembers", request(`/v1/tenants/${TENANT}/members`, { params: { id: TENANT } }))).toEqual([]);
    expect(checkRequest("listAuditEntries", request("/v1/audit?type=a,b&type=c&limit=10"))).toEqual([]);
    expect(checkRequest("acceptInviteCode", request("/v1/invites/accept", { body: { code: "abcdefghijklmnop" } }))).toEqual([]);
  });

  it("pass with or without a token where the contract makes it optional, but not with another credential", () => {
    const lookup = (headers: Record<string, string>) => checkRequest("lookupSharedMarket", request("/v1/shared-markets/lookup", { headers, body: { token: "s".repeat(43) } }));
    expect(lookup(BEARER)).toEqual([]);
    expect(lookup({ "X-Correlation-Id": "c-1" })).toEqual([]);
    expect(lookup({ ...BEARER, Authorization: "Basic abc" })).toEqual(["lookupSharedMarket request: the bearer token is missing"]);
  });
});

describe("requests the contracts forbid", () => {
  it.each<[string, string, ReturnType<typeof request>, RegExp]>([
    ["no token", "listTenants", request("/v1/tenants", { headers: { "X-Correlation-Id": "c" } }), /the bearer token is missing/],
    ["no correlation id", "listTenants", request("/v1/tenants", { headers: { Authorization: "Bearer t" } }), /X-Correlation-Id is missing/],
    ["an unknown query parameter", "listTenants", request("/v1/tenants?page=2"), /query parameter page is not in the contract/],
    ["a limit out of range", "listTenants", request("/v1/tenants?limit=500"), /query limit/],
    ["a repeated single value", "listTenants", request("/v1/tenants?limit=1&limit=2"), /limit is repeated/],
    ["a deposit without its key", "createDeposit", request("/v1/deposits", { body: { amount: 500 } }), /header Idempotency-Key is missing/],
    ["a body with an unknown field", "createDeposit", request("/v1/deposits", { headers: { ...BEARER, "Idempotency-Key": "k" }, body: { amount: 5, currency: "EUR" } }), /additional properties: currency/],
    ["a missing body", "createDeposit", request("/v1/deposits", { headers: { ...BEARER, "Idempotency-Key": "k" } }), /the request body is missing/],
    ["a body where none belongs", "getMe", request("/v1/me", { body: { x: 1 } }), /the contract has no request body/],
    ["a path parameter of the wrong shape", "listMembers", request("/v1/tenants/acme/members", { params: { id: "acme" } }), /path id/],
    ["a missing path parameter", "listMembers", request("/v1/tenants/x/members"), /path parameter id is missing/],
  ])("are reported: %s", (_case, id, facts, expected) => {
    expect(checkRequest(id, facts).join("\n")).toMatch(expected);
  });

  it("are reported for a body that is no JSON or of another type", () => {
    const broken = { ...request("/v1/deposits", { headers: { ...BEARER, "Idempotency-Key": "k" } }), bodyText: "{" };
    broken.headers.set("Content-Type", "application/json");
    expect(checkRequest("createDeposit", broken)).toEqual(["createDeposit request: the body is not JSON"]);
    broken.headers.set("Content-Type", "text/plain");
    expect(checkRequest("createDeposit", broken)).toEqual(["createDeposit request: content type text/plain is not in the contract"]);
  });
});

describe("answers", () => {
  it("pass when the contract has them", () => {
    expect(checkResponse("listMyOrganizations", answer(200, { items: [], nextCursor: null, identityPending: false }))).toEqual([]);
    expect(checkResponse("createDeposit", answer(503, PROBLEM, { "Retry-After": "10" }))).toEqual([]);
  });

  it("are reported for every kind of mistake", () => {
    expect(checkResponse("getMe", answer(418, PROBLEM))).toEqual(["getMe response 418: the status is not in the contract"]);
    expect(checkResponse("listMyOrganizations", answer(200, { items: [] })).join("\n")).toMatch(/must have required property 'nextCursor'/);
    expect(checkResponse("createDeposit", answer(503, PROBLEM))).toContain("createDeposit response 503: Retry-After (whole seconds) is missing");
    expect(checkResponse("getMe", answer(401, { ...PROBLEM, status: 401 }))).toContain("getMe response 401: WWW-Authenticate is missing");
    expect(checkResponse("getMe", answer(200))).toEqual(["getMe response 200: the body is missing"]);
    expect(checkResponse("getMe", { ...answer(200, {}), bodyText: "<html>" })).toEqual(["getMe response 200: the body is not JSON"]);
  });

  it("belong to the service an id names when two services share the id", () => {
    expect(operation("listMarkets").template).toBe("/v1/markets");
    expect(operation("market-data:listMarkets").template).toBe("/v1/market-data/markets");
  });

  it("know only the operations of the contracts", () => {
    expect(() => operation("launchRocket")).toThrow("No operation launchRocket in the contracts");
  });
});

describe("the copies of the contracts", () => {
  // The services sit next to this repository in a working copy; a clone of this repository alone (CI) skips the check.
  it.each(Object.keys(CONTRACT_FILES) as SpecName[])("%s equals the file the service keeps, when that file is next to this repository", (name) => {
    const original = resolve(__dirname, `../../${name}/contracts/openapi.yaml`);
    if (!existsSync(original)) return;
    expect(readFileSync(CONTRACT_FILES[name], "utf8")).toBe(readFileSync(original, "utf8"));
  });

  it("market-data's GraphQL schema equals the file the service keeps, under the same condition", () => {
    const original = resolve(__dirname, "../../market-data/contracts/graphql/schema.graphql");
    if (!existsSync(original)) return;
    expect(readFileSync(GRAPHQL_SCHEMA_FILE, "utf8")).toBe(readFileSync(original, "utf8"));
  });
});
