import { act, render, screen, waitFor } from "@testing-library/react";
import { HttpResponse, delay, http } from "msw";
import { User } from "oidc-client-ts";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { AuthProvider, useAuth } from "../src/auth/AuthContext";
import type { OidcClient } from "../src/auth/oidc";
import { createUserManager } from "../src/auth/oidc";
import { makeJwt } from "./support/jwt";
import { TEST_CONFIG } from "./support/render";
import { server } from "./support/server";

// The login state over the library itself, for what the fake of the other tests does not do: it raises "expired" a second
// after a session that ran out is read, and stores the tokens of a renewal whatever happened meanwhile.

const REALM = TEST_CONFIG.issuer;
const seconds = () => Math.floor(Date.now() / 1000);
const claims = () => ({ iss: REALM, aud: TEST_CONFIG.clientId, sub: "u1", iat: seconds(), exp: seconds() + 300, name: "Ana", preferred_username: "ana" });
const accessToken = () => makeJwt({ sub: "u1", preferred_username: "ana", organization: { acme: { groups: ["/trader"] } } });

const discovery = () =>
  HttpResponse.json({ issuer: REALM, authorization_endpoint: `${REALM}/auth`, token_endpoint: `${REALM}/token`, end_session_endpoint: `${REALM}/logout`, jwks_uri: `${REALM}/certs` });
const tokens = () => HttpResponse.json({ access_token: accessToken(), id_token: makeJwt(claims()), refresh_token: "r2", token_type: "Bearer", expires_in: 300, scope: "openid" });
/** The identity provider, whose token endpoint takes `ms` to answer. */
const identity = (ms: number) =>
  server.use(
    http.get(`${REALM}/.well-known/openid-configuration`, discovery),
    http.post(`${REALM}/token`, async () => {
      await delay(ms);
      return tokens();
    }),
  );

/** Every state the page has shown, in order. */
let seen: string[];

function Panel() {
  const { status, notice, error, logout, refreshSession } = useAuth();
  const line = [status, notice, error?.message].filter(Boolean).join(": ");
  if (seen.at(-1) !== line) seen.push(line);
  return (
    <>
      <button onClick={() => void logout()}>Sign out</button>
      <button onClick={() => void refreshSession()}>Renew</button>
    </>
  );
}

/** The provider over the real library, with a session that ends in `left` seconds. */
async function withSession(left: number) {
  const manager = createUserManager(TEST_CONFIG);
  const user = { access_token: accessToken(), id_token: makeJwt(claims()), refresh_token: "r1", token_type: "Bearer", scope: "openid", profile: claims() as User["profile"], expires_at: seconds() + left };
  await manager.storeUser(new User(user));
  const mount = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider manager={manager as unknown as OidcClient}>
          <Panel />
        </AuthProvider>
      </MemoryRouter>,
    );
  return { manager, mount };
}

const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const press = (name: string) => act(() => screen.getByRole("button", { name }).click());

beforeEach(() => {
  seen = [];
});

describe("the end of the session from before, while the page starts", () => {
  it("does not hide that the identity provider is away", async () => {
    server.use(http.get(`${REALM}/.well-known/openid-configuration`, () => new HttpResponse(null, { status: 503 })));
    const { manager, mount } = await withSession(-20);
    mount("/wallet");
    await waitFor(() => expect(seen.at(-1)).toMatch(/^error: The identity provider does not answer/), { timeout: 12_000 });
    await pause(1100);
    expect(seen).toEqual(["loading", expect.stringMatching(/^error: /)]);
    await expect(manager.getUser()).resolves.not.toBeNull();
  }, 20_000);

  it("does not show the sign-in page while a sign-in is being finished", async () => {
    identity(1300);
    const { manager, mount } = await withSession(-5);
    // The request of a tab that signs in by itself, as the library keeps it.
    const { _client: client } = manager as unknown as { _client: { createSigninRequest(options: object): Promise<{ state: { id: string } }> } };
    const request = await client.createSigninRequest({ state: { returnTo: "/wallet", switchTo: { alias: "acme", name: "Acme" }, silent: true }, request_type: "si:r", prompt: "none" });
    mount(`/auth/callback?code=abc&state=${request.state.id}`);
    await waitFor(() => expect(seen.at(-1)).toBe("authenticated"), { timeout: 5000 });
    expect(seen).toEqual(["loading", "authenticated"]);
  }, 10_000);
});

it("a sign-out leaves nothing of a renewal that was under way", async () => {
  identity(300);
  const { manager, mount } = await withSession(200);
  mount("/wallet");
  await waitFor(() => expect(seen.at(-1)).toBe("authenticated"));

  press("Renew");
  await pause(100);
  press("Sign out");
  await pause(600);

  await expect(manager.getUser()).resolves.toBeNull();
  expect(sessionStorage.getItem("chance.tab-organization")).toBeNull();
  expect(seen.at(-1)).toBe("unauthenticated");
});
