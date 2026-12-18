import { waitFor } from "@testing-library/react";
import { OidcClient as LibraryClient, User } from "oidc-client-ts";
import { describe, expect, it, vi } from "vitest";
import { CALLBACK_PATH, createUserManager, isMissingSigninState, scopeFor, SIGN_UP_PROMPT } from "../src/auth/oidc";
import { TEST_CONFIG } from "./support/render";

const ORIGIN = "http://app.test";
const REALM = "http://login.test/realms/chance";

// Known metadata, so the library does not fetch the discovery document.
const METADATA = {
  issuer: REALM,
  authorization_endpoint: `${REALM}/protocol/openid-connect/auth`,
  token_endpoint: `${REALM}/protocol/openid-connect/token`,
};

describe("createUserManager", () => {
  const manager = createUserManager(TEST_CONFIG, ORIGIN);

  it("uses the code flow with the callback and the start page as return addresses", () => {
    expect(manager.settings).toMatchObject({
      authority: REALM,
      client_id: "web",
      response_type: "code",
      redirect_uri: `${ORIGIN}${CALLBACK_PATH}`,
      post_logout_redirect_uri: `${ORIGIN}/`,
      loadUserInfo: false,
      // Renewal is AuthProvider's: one shared call, because the realm rotates refresh tokens.
      automaticSilentRenew: false,
    });
  });

  it("asks for the plain organization scope, which names no organization until a member of several picks one", () => {
    expect(manager.settings.scope).toBe("openid profile email chance-organization");
  });

  it("takes the page's own origin by default", () => {
    expect(createUserManager(TEST_CONFIG).settings.post_logout_redirect_uri).toBe(`${window.location.origin}/`);
  });

  it("stores the tokens and the login state in sessionStorage and nothing in localStorage", async () => {
    await manager.settings.userStore.set("user", "tokens");
    await manager.settings.stateStore.set("state", "verifier");
    // Both stores put the library's "oidc." in front of the key.
    expect(sessionStorage.getItem("oidc.user")).toBe("tokens");
    expect(sessionStorage.getItem("oidc.state")).toBe("verifier");
    expect(localStorage).toHaveLength(0);
  });

  it("builds a sign-in request with a PKCE challenge (S256)", async () => {
    const request = await new LibraryClient({ ...manager.settings, metadata: METADATA }).createSigninRequest({ state: { returnTo: "/wallet" } });
    const query = new URL(request.url).searchParams;
    expect(request.url.startsWith(METADATA.authorization_endpoint)).toBe(true);
    expect(Object.fromEntries(query)).toMatchObject({
      response_type: "code",
      client_id: "web",
      redirect_uri: `${ORIGIN}${CALLBACK_PATH}`,
      scope: "openid profile email chance-organization",
      code_challenge_method: "S256",
    });
    // 32 bytes of SHA-256, base64url without padding.
    expect(query.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(query.has("prompt")).toBe(false);
  });

  it("puts the sign-up prompt on the authorization request, next to the same flow and return address", async () => {
    // signinRedirect hands its arguments to this call, so what it builds here is what the browser is sent to.
    const client = new LibraryClient({ ...manager.settings, metadata: METADATA });
    const request = await client.createSigninRequest({ state: { returnTo: "/join" }, prompt: SIGN_UP_PROMPT });
    const query = new URL(request.url).searchParams;
    expect(query.getAll("prompt")).toEqual(["create"]);
    expect(Object.fromEntries(query)).toMatchObject({
      response_type: "code",
      client_id: "web",
      redirect_uri: `${ORIGIN}${CALLBACK_PATH}`,
      scope: "openid profile email chance-organization",
      code_challenge_method: "S256",
    });
  });

  it("still raises the expiring event with its own renewal off", async () => {
    const own = createUserManager(TEST_CONFIG, ORIGIN);
    const expiring = vi.fn();
    own.events.addAccessTokenExpiring(expiring);
    // 30 seconds left is inside the library's one-minute notice, so the event comes about a second later.
    const soon = Math.floor(Date.now() / 1000) + 30;
    await own.storeUser(new User({ access_token: "token", token_type: "Bearer", profile: { sub: "u1" } as User["profile"], expires_at: soon }));
    await own.getUser();
    await waitFor(() => expect(expiring).toHaveBeenCalledOnce(), { timeout: 4000 });
    await own.removeUser();
  });
});

describe("isMissingSigninState", () => {
  const manager = createUserManager(TEST_CONFIG, ORIGIN);
  const failureOf = (url: string) => manager.signinCallback(url).then(() => expect.fail("the callback was accepted"), (error: unknown) => error);

  it("knows the library's failure for a callback whose state this tab does not have", async () => {
    // No sign-in started in this tab, so its store has no state; the library stops before any request.
    const error = await failureOf(`${ORIGIN}${CALLBACK_PATH}?code=abc&state=from-another-tab`);
    expect(isMissingSigninState(error)).toBe(true);
  });

  it("tells it apart from a callback without a state and from other failures", async () => {
    expect(isMissingSigninState(await failureOf(`${ORIGIN}${CALLBACK_PATH}?code=abc`))).toBe(false);
    expect(isMissingSigninState(new Error("invalid_grant"))).toBe(false);
    expect(isMissingSigninState("No matching state found in storage")).toBe(false);
  });
});

describe("scopeFor", () => {
  it("names one organization when it is given an alias", () => {
    expect(scopeFor("acme-traders")).toBe("openid profile email chance-organization:acme-traders");
    expect(scopeFor(null)).toBe("openid profile email chance-organization");
  });

  it.each(["acme traders", "acme:x", "a/b", "ä"])("refuses the alias %j", (alias) => {
    expect(() => scopeFor(alias)).toThrow("The organization alias is not valid");
  });
});
