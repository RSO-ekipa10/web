import { describe, expect, it } from "vitest";
import { hasAnyRole } from "../src/auth/access";
import { safeReturnTo } from "../src/auth/return-to";
import { APP_ROLES, isRole, ROLE_LABELS } from "../src/auth/roles";
import { decodeJwtPayload, rolesFromClaims, tenantFromClaims, TokenError, userFromTokens } from "../src/auth/token";
import { makeJwt } from "./support/jwt";

const segment = (text: string) => Buffer.from(text).toString("base64url");

describe("decodeJwtPayload", () => {
  it("reads the claims, UTF-8 included", () => {
    expect(decodeJwtPayload(makeJwt({ sub: "u1", name: "Čedomir Šušteršič" }))).toEqual({ sub: "u1", name: "Čedomir Šušteršič" });
  });

  it("reads a payload whose base64 needs padding", () => {
    // Payloads of 11, 12 and 13 bytes: their base64url lacks one, no and two "=".
    for (const sub of ["a", "ab", "abc"]) expect(decodeJwtPayload(makeJwt({ sub }))).toEqual({ sub });
  });

  it.each([
    ["one part", "abc"],
    ["two parts", "a.b"],
    ["four parts", "a.b.c.d"],
    ["an empty payload", "a..c"],
  ])("calls a token with %s no JWT", (_case, token) => {
    expect(() => decodeJwtPayload(token)).toThrow(new TokenError("The access token is not a JWT"));
  });

  it.each([
    ["characters outside base64url", "a.%%%.c"],
    ["text that is not JSON", `a.${segment("hello")}.c`],
    ["a JSON list", `a.${segment("[1,2]")}.c`],
    ["JSON null", `a.${segment("null")}.c`],
  ])("cannot read a payload of %s", (_case, token) => {
    expect(() => decodeJwtPayload(token)).toThrow("The access token cannot be read");
  });
});

describe("rolesFromClaims, token contract v2", () => {
  const inAcme = (groups: unknown) => ({ organization: { acme: { id: "acme", groups } } });

  it("takes platform-admin from the realm roles", () => {
    expect(rolesFromClaims({ realm_access: { roles: ["offline_access", "platform-admin"] } })).toEqual(["platform-admin"]);
  });

  it.each([
    ["/trader", "trader"],
    ["/tenant-admin", "tenant-admin"],
  ])("takes the tenant role from the organization's group %s", (group, role) => {
    expect(rolesFromClaims(inAcme([group]))).toEqual([role]);
  });

  it("lists both kinds in the order of the app roles", () => {
    expect(rolesFromClaims({ ...inAcme(["/tenant-admin"]), realm_access: { roles: ["platform-admin"] } })).toEqual(["tenant-admin", "platform-admin"]);
  });

  it("ignores realm roles named like the tenant roles", () => {
    expect(rolesFromClaims({ realm_access: { roles: ["trader", "tenant-admin"] } })).toEqual([]);
    expect(rolesFromClaims({ realm_access: { roles: ["trader"] }, ...inAcme([]) })).toEqual([]);
  });

  it.each([
    ["both groups", ["/trader", "/tenant-admin"]],
    ["an unknown group", ["/auditors"]],
    ["a group without its slash", ["trader"]],
    ["a group that is no text", [7]],
    ["groups that are no list", "/trader"],
    ["no groups", undefined],
  ])("gives no tenant role for %s", (_case, groups) => {
    expect(rolesFromClaims(inAcme(groups))).toEqual([]);
  });

  it.each([
    ["no organization", {}],
    ["a list of aliases", ["acme"]],
    ["two organizations", { a: { groups: ["/trader"] }, b: { groups: ["/trader"] } }],
    ["an entry that is no object", { acme: "/trader" }],
    ["only an empty alias", { "": { groups: ["/trader"] } }],
  ])("gives no tenant role for %s", (_case, organization) => {
    expect(rolesFromClaims({ organization })).toEqual([]);
  });

  it.each([[{}], [{ realm_access: null }], [{ realm_access: [] }], [{ realm_access: { roles: "platform-admin" } }]])("finds nothing in %j", (claims) => {
    expect(rolesFromClaims(claims)).toEqual([]);
  });
});

describe("tenantFromClaims", () => {
  it.each([
    ["one alias", "acme"],
    ["a list with one alias", ["acme"]],
    ["an object keyed by alias", { acme: { id: "x" } }],
    ["a list that also holds an empty alias and a number", ["", "acme", 3]],
  ])("reads the tenant from %s", (_case, organization) => {
    expect(tenantFromClaims({ organization })).toBe("acme");
  });

  it.each([[undefined], [""], [[]], [{}], [42], [null]])("has no tenant for %j", (organization) => {
    expect(tenantFromClaims({ organization })).toBeNull();
  });

  it.each([[["a", "b"]], [{ a: {}, b: {} }]])("refuses a token with two organizations: %j", (organization) => {
    expect(() => tenantFromClaims({ organization })).toThrow(new TokenError("The token belongs to more than one organization"));
  });
});

describe("userFromTokens", () => {
  it("combines the access token with the ID token's name and e-mail", () => {
    const access = makeJwt({ sub: "u1", preferred_username: "old", organization: { acme: { groups: ["/trader"] } } });
    expect(userFromTokens(access, { name: "Ana Novak", email: "ana@example.test", preferred_username: "ana" })).toEqual({
      id: "u1",
      username: "ana",
      name: "Ana Novak",
      email: "ana@example.test",
      roles: ["trader"],
      tenantId: "acme",
    });
  });

  it("falls back to the access token's claims, then to the user id", () => {
    expect(userFromTokens(makeJwt({ sub: "u1", name: "Ana", email: "a@example.test", preferred_username: "ana" }))).toEqual({
      id: "u1",
      username: "ana",
      name: "Ana",
      email: "a@example.test",
      roles: [],
      tenantId: null,
    });
    expect(userFromTokens(makeJwt({ sub: "u1", name: "  " }), { name: "" })).toMatchObject({ username: "u1", name: "u1", email: null });
  });

  it("takes the subject of the ID token when the access token has none", () => {
    expect(userFromTokens(makeJwt({}), { sub: "u2" }).id).toBe("u2");
  });

  it("needs a subject", () => {
    expect(() => userFromTokens(makeJwt({ name: "Ana" }))).toThrow("The access token has no subject");
  });
});

describe("roles", () => {
  it("knows exactly the three app roles, each with a label", () => {
    expect(APP_ROLES.filter(isRole)).toEqual(["trader", "tenant-admin", "platform-admin"]);
    expect(Object.keys(ROLE_LABELS)).toEqual([...APP_ROLES]);
    for (const other of ["admin", "default-roles-chance", 1, null]) expect(isRole(other)).toBe(false);
  });

  it("tells whether a user has one of several roles", () => {
    const user = { id: "u", username: "u", name: "U", email: null, roles: ["trader" as const], tenantId: "t" };
    expect(hasAnyRole(user, ["tenant-admin", "trader"])).toBe(true);
    expect(hasAnyRole(user, ["platform-admin"])).toBe(false);
    expect(hasAnyRole(user, [])).toBe(false);
  });
});

describe("safeReturnTo", () => {
  it.each(["/", "/wallet", "/markets/42?tab=orders", "/profile#email"])("keeps the path %s", (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    "https://elsewhere.test",
    "//elsewhere.test",
    "/\\elsewhere.test",
    "wallet",
    "",
    "/auth/callback",
    "/auth/callback?code=1&state=2",
    7,
    undefined,
    { path: "/wallet" },
  ])("sends %j back to the start page", (value) => {
    expect(safeReturnTo(value)).toBe("/");
  });
});
