import { ErrorResponse, ErrorTimeout } from "oidc-client-ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LONG_PAUSES_MS, SHORT_PAUSES_MS, isRefusal, renewPatiently } from "../src/auth/renewal";

const always = () => Promise.resolve(true);

describe("isRefusal", () => {
  it.each([
    ["a spent refresh token", new ErrorResponse({ error: "invalid_grant" }), true],
    ["a client the realm does not know", new ErrorResponse({ error: "invalid_client" }), true],
    ["a provider that asks to come back", new ErrorResponse({ error: "temporarily_unavailable" }), false],
    ["a provider that failed itself", new ErrorResponse({ error: "server_error" }), false],
    ["Keycloak without its database", new ErrorResponse({ error: "unknown_error" }), false],
    ["no answer in time", new ErrorTimeout("Network timed out"), false],
    ["no connection", new TypeError("Failed to fetch"), false],
    ["the gateway's error page", new Error("Invalid response Content-Type: text/html"), false],
  ])("%s", (_what, error, refusal) => {
    expect(isRefusal(error)).toBe(refusal);
  });
});

describe("renewPatiently", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => vi.restoreAllMocks());

  const down = () => Promise.reject(new TypeError("Failed to fetch"));

  /** When each try came, in ms, and how it ended. */
  async function run(renew: () => Promise<string>, pauses: readonly number[] = SHORT_PAUSES_MS, wanted = always) {
    const tries: number[] = [];
    const begun = Date.now();
    const end = renewPatiently(
      () => {
        tries.push(Date.now() - begun);
        return renew();
      },
      pauses,
      wanted,
    ).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    return { tries, end: await end };
  }

  it("tries again after each pause while there is no answer, and reports the last failure", async () => {
    expect(await run(down)).toEqual({ tries: [0, 1000, 4000], end: new TypeError("Failed to fetch") });
  });

  it("stops at the first success", async () => {
    const renew = vi.fn(down).mockImplementationOnce(down).mockImplementationOnce(() => Promise.resolve("renewed") as never);
    expect(await run(renew)).toEqual({ tries: [0, 1000], end: "renewed" });
  });

  it("never repeats a refusal", async () => {
    const refusal = new ErrorResponse({ error: "invalid_grant" });
    expect(await run(() => Promise.reject(refusal))).toEqual({ tries: [0], end: refusal });
  });

  it("stops when the session is gone meanwhile", async () => {
    const { tries } = await run(down, SHORT_PAUSES_MS, () => Promise.resolve(false));
    expect(tries).toEqual([0]);
  });

  it("shortens the pauses at random by up to half, so that not every browser comes back at once", async () => {
    vi.mocked(Math.random).mockReturnValue(0.999_999);
    const { tries } = await run(down);
    expect(tries.map((at) => Math.round(at / 10) * 10)).toEqual([0, 500, 2000]);
  });

  it("outlasts a restart of the identity provider when nobody waits, within the minute the token has left", async () => {
    const { tries } = await run(down, LONG_PAUSES_MS);
    expect(tries.at(-1)).toBeGreaterThanOrEqual(45_000);
    expect(tries.at(-1)).toBeLessThan(60_000);
  });
});
