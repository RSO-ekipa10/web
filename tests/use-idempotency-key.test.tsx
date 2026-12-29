import { renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/errors";
import { AuthContext } from "../src/auth/AuthContext";
import type { AuthContextValue } from "../src/auth/AuthContext";
import { KEY_LIFETIME_MS, MOST_STORED, useIdempotencyKey } from "../src/lib/use-idempotency-key";
import { OTHER_TENANT_ID, TENANT_ID, USER_ID } from "./support/fixtures";

const failed = (status: number, code: string | null = null) => new ApiError({ status, code, type: "about:blank", title: "x" });

const session = (id: string, tenantId: string | null): AuthContextValue => ({
  status: "authenticated",
  user: { id, username: "ana", name: "Ana Novak", email: null, roles: ["trader"], tenantId },
  movedFrom: null,
  error: null,
  notice: null,
  login: () => Promise.resolve(),
  logout: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  refreshSession: () => Promise.resolve(false),
  expireSession: () => Promise.resolve(),
});

/** The keys of a form on a page just loaded: whatever another call here knows comes from the tab's storage. */
function form({ scope = "test", user = USER_ID, tenant = TENANT_ID, strict = false }: { scope?: string; user?: string; tenant?: string | null; strict?: boolean } = {}) {
  const value = session(user, tenant);
  const wrapper = ({ children }: { children: ReactNode }) => {
    const signedIn = <AuthContext value={value}>{children}</AuthContext>;
    return strict ? <StrictMode>{signedIn}</StrictMode> : signedIn;
  };
  return renderHook(() => useIdempotencyKey(scope), { wrapper }).result.current;
}

describe("the key of an attempt", () => {
  /** The outcome done() reports for the answer, and whether the same request then keeps its key. */
  function after(...answers: unknown[]) {
    const { keyFor, done } = form();
    const first = keyFor("buy:30");
    let unknown = false;
    for (const answer of answers) {
      keyFor("buy:30");
      unknown = done(answer);
    }
    return { unknown, kept: keyFor("buy:30") === first };
  }

  it.each<[string, unknown, { unknown: boolean; kept: boolean }]>([
    ["a success", undefined, { unknown: false, kept: false }],
    ["a refusal", failed(409, "market_not_open"), { unknown: false, kept: false }],
    ["too many requests", failed(429), { unknown: false, kept: true }],
    ["a service that asks to come back", failed(503, "orders_paused"), { unknown: false, kept: true }],
    ["no answer", failed(0), { unknown: true, kept: true }],
    ["a database that went away", failed(503, "database_unavailable"), { unknown: true, kept: true }],
    ["an error that is no answer", new TypeError("x"), { unknown: true, kept: true }],
  ])("after %s", (_answer, error, expected) => {
    expect(after(error)).toEqual(expected);
  });

  it.each([
    failed(401, "unauthorized"),
    failed(403, "forbidden"),
    failed(403, "no_tenant"),
    failed(429),
    failed(429, "tenant_busy"),
    failed(503, "tenant_not_ready"),
    failed(503, "identity_provider_unavailable"),
  ])(
    "stays open when a repeat is refused before the first try was looked for ($status $code)",
    (refusal) => {
      expect(after(failed(504), refusal)).toEqual({ unknown: true, kept: true });
    },
  );

  it.each([
    ["does not get that far", failed(401, "unauthorized"), true],
    ["is refused for good", failed(409, "too_many_open_deposits"), false],
  ])("of a request that waits at the service: a repeat that %s", (_repeat, refusal, kept) => {
    expect(after(failed(503, "provider_unavailable"), refusal)).toEqual({ unknown: false, kept });
  });

  it("is not kept for a request that never got that far itself", () => {
    const { keyFor, done } = form();
    const first = keyFor("buy:30");
    done(failed(401, "unauthorized"));
    expect(keyFor("buy:30")).not.toBe(first);
  });

  it("is settled by a repeat that the service refuses after it found no first try", () => {
    expect(after(failed(504), failed(409, "insufficient_credits"))).toEqual({ unknown: false, kept: false });
    expect(after(failed(504), failed(503, "orders_paused"))).toEqual({ unknown: false, kept: true });
  });

  it("stays through any number of other requests", () => {
    const { keyFor, done } = form();
    const first = keyFor("buy:30");
    done(failed(504));
    for (let amount = 100; amount < 110; amount += 1) {
      expect(keyFor(`buy:${amount}`)).not.toBe(first);
      done(failed(504));
    }
    expect(keyFor("buy:30")).toBe(first);
  });
});

describe("a key across a reload", () => {
  const NAME = `chance.pending-key.${USER_ID}.${TENANT_ID}.test`;
  const stored = () => JSON.parse(sessionStorage.getItem(NAME) ?? "[]") as Record<string, unknown>[];

  afterEach(() => vi.restoreAllMocks());

  it("is kept from the moment the request goes out", () => {
    const key = form().keyFor("buy:30");
    expect(stored()).toEqual([{ signature: "buy:30", key, open: true, at: expect.any(Number) as number }]);
    expect(form().keyFor("buy:30")).toBe(key);
    expect(form().keyFor("buy:31")).not.toBe(key);
  });

  it.each<[string, unknown, boolean]>([
    ["no answer", failed(0), true],
    ["an answer that asks to come back", failed(503, "orders_paused"), true],
    ["a success", undefined, false],
    ["a refusal", failed(409, "market_not_open"), false],
  ])("after %s: kept is what the page itself would keep", (_answer, error, kept) => {
    const { keyFor, done } = form();
    const key = keyFor("buy:30");
    done(error);
    expect(sessionStorage.getItem(NAME) !== null).toBe(kept);
    expect(form().keyFor("buy:30") === key).toBe(kept);
  });

  it("stays unknown when the repeat after the reload is refused before the first try was looked for", () => {
    const key = form().keyFor("buy:30");
    const { keyFor, done } = form();
    keyFor("buy:30");
    expect(done(failed(429))).toBe(true);
    expect(form().keyFor("buy:30")).toBe(key);
  });

  it("belongs to one form, one user and one organization", () => {
    const key = form().keyFor("buy:30");
    const others = [form({ scope: "other" }), form({ user: "someone-else" }), form({ tenant: OTHER_TENANT_ID })];
    for (const { keyFor } of others) expect(keyFor("buy:30")).not.toBe(key);
    expect(form().keyFor("buy:30")).toBe(key);
  });

  it("is stored under no name without an organization", () => {
    const { keyFor } = form({ tenant: null });
    expect(keyFor("buy:30")).toBe(keyFor("buy:30"));
    expect(sessionStorage).toHaveLength(0);
  });

  it("is kept for the newest attempts, those with an unknown outcome first", () => {
    const { keyFor, done } = form();
    const lost = keyFor("lost");
    done(failed(504));
    const later = keyFor("later");
    done(failed(429));
    for (let amount = 2; amount < MOST_STORED; amount += 1) {
      keyFor(`buy:${amount}`);
      done(failed(504));
    }
    expect(stored()).toHaveLength(MOST_STORED);
    keyFor("one more");
    expect(stored()).toHaveLength(MOST_STORED);
    expect(form().keyFor("lost")).toBe(lost);
    expect(form().keyFor("later")).not.toBe(later);
  });

  it("comes back into the storage when the attempt that pushed it out is settled", () => {
    const { keyFor, done } = form();
    const keys = Array.from({ length: MOST_STORED }, (_, index) => {
      const key = keyFor(`buy:${index}`);
      done(failed(504));
      return key;
    });
    const before = stored();
    keyFor("one more");
    expect(stored().map(({ signature }) => signature)).not.toContain("buy:0");
    done(failed(409, "market_not_open"));
    expect(stored()).toEqual(before);
    // Neither does one that was only put off keep an open one out.
    keyFor("one more");
    done(failed(429));
    expect(stored()).toEqual(before);
    expect(keys.map((_, index) => form().keyFor(`buy:${index}`))).toEqual(keys);
  });

  it.each<[string, unknown]>([
    ["a success", undefined],
    ["a refusal", failed(409, "market_not_open")],
    ["no answer", failed(0)],
    ["an answer that asks to come back", failed(429)],
  ])("is not touched by %s to an earlier attempt of the same request, which came late", (_answer, error) => {
    const left = form();
    const first = left.keyFor("buy:30");
    // Whoever came back has dropped that attempt meanwhile.
    sessionStorage.removeItem(NAME);
    const back = form();
    const second = back.keyFor("buy:30");
    back.done(failed(504));
    left.done(error);
    expect(second).not.toBe(first);
    expect(form().keyFor("buy:30")).toBe(second);
    expect(back.keyFor("buy:30")).toBe(second);
  });

  it("is not stored again by a late answer once it was dropped", () => {
    const { keyFor, done } = form();
    keyFor("buy:30");
    sessionStorage.removeItem(NAME);
    done(failed(504));
    expect(sessionStorage.getItem(NAME)).toBeNull();
  });

  it("goes when it is forgotten, which makes room for one that was pushed out", () => {
    const { keyFor, done, forget, holds } = form();
    for (let amount = 0; amount <= MOST_STORED; amount += 1) {
      keyFor(`buy:${amount}`);
      done(failed(504));
    }
    expect(form().openSignatures()).not.toContain("buy:0");
    forget("buy:3");
    expect([holds("buy:3"), holds("buy:0")]).toEqual([false, true]);
    expect(form().openSignatures()).toEqual(["buy:0", "buy:1", "buy:2", "buy:4", "buy:5"]);
  });

  it("is settled by an answer that comes after the form is gone", () => {
    const { result, unmount } = renderHook(() => useIdempotencyKey("test"), {
      wrapper: ({ children }: { children: ReactNode }) => <AuthContext value={session(USER_ID, TENANT_ID)}>{children}</AuthContext>,
    });
    const { keyFor, done } = result.current;
    keyFor("buy:30");
    unmount();
    expect(stored()).toHaveLength(1);
    done();
    expect(sessionStorage.getItem(NAME)).toBeNull();
  });

  it("works the same when React renders everything twice", () => {
    const { keyFor, done } = form({ strict: true });
    const key = keyFor("buy:30");
    done(failed(504));
    expect(keyFor("buy:30")).toBe(key);
    expect(form({ strict: true }).keyFor("buy:30")).toBe(key);
    done();
    expect(sessionStorage.getItem(NAME)).toBeNull();
    expect(keyFor("buy:30")).not.toBe(key);
  });

  it("is kept on the page when the clock is set back", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-26T10:00:00Z"));
    const { keyFor, done } = form();
    const key = keyFor("buy:30");
    done(failed(504));
    vi.setSystemTime(Date.parse("2026-12-26T09:00:00Z"));
    expect(keyFor("buy:30")).toBe(key);
  });

  it("is used for a day after the first request, on the same page too, and repeats do not extend it", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.parse("2026-12-26T10:00:00Z");
    vi.setSystemTime(start);
    const page = form();
    const key = page.keyFor("buy:30");
    page.done(failed(504));
    vi.setSystemTime(start + KEY_LIFETIME_MS - 1);
    expect(page.keyFor("buy:30")).toBe(key);
    page.done(failed(504));
    expect(form().keyFor("buy:30")).toBe(key);
    vi.setSystemTime(start + KEY_LIFETIME_MS);
    expect(form().keyFor("buy:30")).not.toBe(key);
    expect(page.keyFor("buy:30")).not.toBe(key);
  });

  const KEY = "0b7c1c3e-5d1f-4c55-9a51-0d3a4c1f2b6e";
  const entry = (changes: object = {}) => ({ signature: "buy:30", key: KEY, open: true, at: Date.now(), ...changes });

  it("is read back in the stored form", () => {
    sessionStorage.setItem(NAME, JSON.stringify([entry()]));
    expect(form().keyFor("buy:30")).toBe(KEY);
  });

  it.each<[string, () => string]>([
    ["no JSON", () => "{"],
    ["no list", () => JSON.stringify(entry())],
    ["null", () => "null"],
    ["entries that are no objects", () => JSON.stringify([null, 1, "buy:30", [KEY]])],
    ["no signature", () => JSON.stringify([entry({ signature: undefined })])],
    ["a key that is no UUID", () => JSON.stringify([entry({ key: "abc\r\nX-Other: 1" })])],
    ["a flag of another type", () => JSON.stringify([entry({ open: "yes" })])],
    ["a time that is no number", () => JSON.stringify([entry({ at: "now" })])],
    ["a time in the future", () => JSON.stringify([entry({ at: Date.now() + KEY_LIFETIME_MS })])],
  ])("is not taken from damaged storage: %s", (_case, text) => {
    sessionStorage.setItem(NAME, text());
    const { keyFor } = form();
    const key = keyFor("buy:30");
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(key).not.toBe(KEY);
    expect(stored()).toEqual([entry({ key, at: expect.any(Number) })]);
  });

  it.each(["setItem", "getItem", "removeItem"] as const)("does without the storage when %s fails", (method) => {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException("No", "QuotaExceededError");
    });
    const { keyFor, done } = form();
    const key = keyFor("buy:30");
    expect(done(failed(504))).toBe(true);
    expect(keyFor("buy:30")).toBe(key);
    expect(done()).toBe(false);
    expect(keyFor("buy:30")).not.toBe(key);
  });
});
