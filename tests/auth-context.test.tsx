import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ErrorResponse } from "oidc-client-ts";
import type { User } from "oidc-client-ts";
import { StrictMode, useState } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/errors";
import { AuthProvider, useAuth } from "../src/auth/AuthContext";
import { pickerAskedFor, rememberPickerAsked } from "../src/auth/organization-picker";
import { refusedSwitchOf } from "../src/auth/organization-switch";
import { nameTabOrganization, rememberTabOrganization, tabOrganization } from "../src/auth/tab-organization";
import { reloadPage } from "../src/lib/navigation";
import { useFakeClock } from "./support/clock";
import { createFakeOidc, oidcUser, renewTo } from "./support/fake-oidc";
import type { FakeOidc } from "./support/fake-oidc";

vi.mock("../src/lib/navigation", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), reloadPage: vi.fn() }));

const GLOBEX = { alias: "globex-id", name: "Globex" };
/** A membership as the list has it, with more than the switch needs. */
const GLOBEX_MEMBERSHIP = { ...GLOBEX, slug: "globex", role: "trader" };

/** Shows the auth state as text and offers every action as a button. */
function Panel() {
  const auth = useAuth();
  const { pathname, state } = useLocation();
  const [answer, setAnswer] = useState("");
  const show = (value: unknown) => setAnswer(String(value));
  return (
    <>
      <output aria-label="status">{auth.status}</output>
      <output aria-label="path">{pathname}</output>
      <output aria-label="refused switch">{refusedSwitchOf(state)?.name}</output>
      <output aria-label="user">{auth.user ? [auth.user.name, auth.user.roles.join("+"), auth.user.tenantId ?? "-"].join(" / ") : "-"}</output>
      <output aria-label="error">{auth.error?.message}</output>
      <output aria-label="notice">{auth.notice}</output>
      <output aria-label="moved from">{auth.movedFrom?.name}</output>
      <output aria-label="answer">{answer}</output>
      <button onClick={() => void auth.login("/wallet")}>log in to the wallet</button>
      <button onClick={() => void auth.login("https://elsewhere.test")}>log in elsewhere</button>
      <button onClick={() => void auth.login()}>log in</button>
      <button onClick={() => void auth.login("/portfolio", { organization: GLOBEX_MEMBERSHIP })}>log in to Globex</button>
      <button onClick={() => void auth.login("/join", { create: true })}>create an account</button>
      <button onClick={() => void auth.logout()}>log out</button>
      <button onClick={() => void auth.getAccessToken().then(show, (error: unknown) => show(error instanceof ApiError ? `${error.status} ${error.code}` : error))}>token</button>
      <button onClick={() => void auth.refreshSession().then(show)}>refresh</button>
      <button onClick={() => void auth.expireSession()}>expire</button>
    </>
  );
}

function mount(oidc: FakeOidc, { path = "/", strict = false } = {}) {
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider manager={oidc.client}>
        <Panel />
      </AuthProvider>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const read = (name: string) => screen.getByRole("status", { name }).textContent;
const press = (name: string) => userEvent.setup().click(screen.getByRole("button", { name }));
/** What the identity provider answers for a refresh token it no longer takes. */
const refusal = () => new ErrorResponse({ error: "invalid_grant", error_description: "Session not active" });
const settled = (status: string) => waitFor(() => expect(read("status")).toBe(status));

/** What a browser with site data turned off throws for sessionStorage. */
const refuseStorage = () => {
  throw new DOMException("The operation is insecure", "SecurityError");
};

/** A renewal that stays open until the test settles it. */
function heldRenewal(oidc: FakeOidc) {
  let resolve: (user: User | null) => void = () => undefined;
  const renewal = new Promise<User | null>((done) => (resolve = done));
  oidc.signinSilent.mockReturnValue(renewal);
  return (user: User | null) =>
    act(async () => {
      resolve(user);
      await renewal;
    });
}

describe("at start", () => {
  it("is loading first", () => {
    mount(createFakeOidc());
    expect(read("status")).toBe("loading");
  });

  it("is signed out without a stored session", async () => {
    mount(createFakeOidc());
    await settled("unauthenticated");
    expect(read("user")).toBe("-");
  });

  it("picks up the stored session with roles and tenant from the token", async () => {
    mount(createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] })));
    await settled("authenticated");
    expect(read("user")).toBe("Ana Novak / trader / acme");
  });

  it("renews a stored session that has run out before it shows it", async () => {
    const oidc = createFakeOidc(oidcUser({ expired: true }));
    oidc.signinSilent.mockResolvedValue(oidcUser({ roles: ["tenant-admin"], organization: { acme: {} } }));
    mount(oidc);
    await settled("authenticated");
    expect(read("user")).toBe("Ana Novak / tenant-admin / acme");
  });


  it("keeps a session that has run out while the identity provider does not answer, and says so", async () => {
    useFakeClock();
    const oidc = createFakeOidc(oidcUser({ expired: true }));
    oidc.signinSilent.mockRejectedValue(new TypeError("Failed to fetch"));
    mount(oidc);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(read("status")).toBe("error");
    expect(read("error")).toBe("The identity provider does not answer. Load the page again in a moment to go on where you were.");
    expect(oidc.signinSilent).toHaveBeenCalledTimes(3);
    expect(oidc.removeUser).not.toHaveBeenCalled();
  });

  it("refuses a token with two organizations", async () => {
    mount(createFakeOidc(oidcUser({ organization: ["a", "b"] })));
    await settled("error");
    expect(read("error")).toBe("The token belongs to more than one organization");
  });

  it("reports storage that cannot be read, also when the failure is no Error", async () => {
    const oidc = createFakeOidc();
    oidc.getUser.mockRejectedValue("storage unavailable");
    mount(oidc);
    await settled("error");
    expect(read("error")).toBe("storage unavailable");
  });
});

describe("back from the identity provider", () => {
  const CALLBACK = "/auth/callback?code=abc&state=xyz";

  it("finishes the login and goes on to the page the user asked for", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(oidcUser({ roles: ["platform-admin"], state: { returnTo: "/wallet" } }));
    mount(oidc, { path: CALLBACK });
    await settled("authenticated");
    // The navigation comes a render after the status.
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(oidc.signinCallback).toHaveBeenCalledWith(`${window.location.origin}${CALLBACK}`);
  });

  it("goes to the start page instead of an address outside the app", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(oidcUser({ state: { returnTo: "//elsewhere.test" } }));
    mount(oidc, { path: CALLBACK });
    await waitFor(() => expect(read("path")).toBe("/"));
  });

  it("goes to the start page when the state has no address", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(oidcUser());
    mount(oidc, { path: CALLBACK });
    await waitFor(() => expect(read("path")).toBe("/"));
  });

  it("redeems the code once, also under StrictMode", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(oidcUser({ state: {} }));
    mount(oidc, { path: CALLBACK, strict: true });
    await settled("authenticated");
    expect(oidc.signinCallback).toHaveBeenCalledOnce();
  });

  it("reports a refused or broken login", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error("access_denied"));
    mount(oidc, { path: "/auth/callback?error=access_denied" });
    await settled("error");
    expect(read("error")).toBe("access_denied");
  });

  it("goes on to the page of the latest sign-in when an old callback fails but the session is still valid", async () => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    const first = mount(oidc);
    await settled("authenticated");
    await press("log in to the wallet");
    first.unmount();

    // Back after signing in: the identity provider sends the spent callback again.
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    mount(oidc, { path: "/auth/callback?error=temporarily_unavailable&state=spent" });

    await settled("authenticated");
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("user")).toBe("Ana Novak / trader / acme");
    expect(read("error")).toBe("");
  });

  it("goes on to the start page when no sign-in of this tab named a page", async () => {
    const oidc = createFakeOidc(oidcUser());
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    mount(oidc, { path: "/auth/callback?error=temporarily_unavailable&state=spent" });
    await settled("authenticated");
    await waitFor(() => expect(read("path")).toBe("/"));
  });

  it("goes on to the start page when the tab's storage cannot say which page", async () => {
    const oidc = createFakeOidc(oidcUser());
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuseStorage);
    try {
      mount(oidc, { path: "/auth/callback?error=temporarily_unavailable&state=spent" });
      await settled("authenticated");
    } finally {
      spy.mockRestore();
    }
    await waitFor(() => expect(read("path")).toBe("/"));
  });

  it("goes on silently after a step of a sign-in that was over already", async () => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    const first = mount(oidc);
    await settled("authenticated");
    await press("log in to the wallet");
    first.unmount();

    // The organization picker clicked twice: only the answer to the second click reaches the tab.
    oidc.signinCallback.mockRejectedValue(new ErrorResponse({ error: "temporarily_unavailable", error_description: "authentication_expired", userState: { returnTo: "/wallet" } }));
    mount(oidc, { path: "/auth/callback?error=temporarily_unavailable&error_description=authentication_expired&state=picker" });

    await settled("authenticated");
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("user")).toBe("Ana Novak / trader / acme");
  });

  it.each([
    ["an error answer of the identity provider", new ErrorResponse({ error: "access_denied", userState: { returnTo: "/" } })],
    ["another answer about the sign-in's time", new ErrorResponse({ error: "temporarily_unavailable", error_description: "The server is busy" })],
    ["a token request that fails", new Error("Failed to fetch")],
  ])("shows the error page for %s, also while the stored session is valid", async (_, failure) => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    oidc.signinCallback.mockRejectedValue(failure);
    mount(oidc, { path: CALLBACK });
    await settled("error");
    expect(read("error")).toBe(failure.message);
  });

  it("reports a failed callback when the stored session has run out", async () => {
    const oidc = createFakeOidc(oidcUser({ expired: true }));
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    mount(oidc, { path: "/auth/callback?error=temporarily_unavailable&state=spent" });
    await settled("error");
    expect(read("error")).toBe("No matching state found in storage");
  });

  it("reports a failed callback when the stored session cannot be read either", async () => {
    const oidc = createFakeOidc(oidcUser());
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    oidc.getUser.mockRejectedValue(new Error("storage unavailable"));
    mount(oidc, { path: "/auth/callback?state=spent" });
    await settled("error");
    expect(read("error")).toBe("No matching state found in storage");
  });

  it("stays signed out when the callback brings no user", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(undefined);
    mount(oidc, { path: CALLBACK });
    await settled("unauthenticated");
  });
});

describe("a plain sign-in whose token names one organization", () => {
  const CALLBACK = "/auth/callback?code=abc&state=plain";
  const plain = () => oidcUser({ roles: ["trader"], organization: ["globex-id"], state: { returnTo: "/wallet" } });

  /** The callback of that sign-in; the library stores the user it brings. */
  function plainCallback() {
    const answer = plain();
    const oidc = createFakeOidc();
    oidc.signinCallback.mockImplementation(() => {
      oidc.user = answer;
      return Promise.resolve(answer);
    });
    return oidc;
  }

  it("signs in once more by its name, in place of this page, and still knows where to go", async () => {
    const oidc = plainCallback();
    mount(oidc, { path: CALLBACK, strict: true });

    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenCalledWith({
      state: { returnTo: "/wallet", switchTo: { alias: "globex-id", name: "your organization" } },
      scope: "openid profile email chance-organization:globex-id",
      redirectMethod: "replace",
    });
    expect(read("status")).toBe("loading");
  });

  it("leaves no note of whoever used the tab before, so a second sign-in that is cut off ends well", async () => {
    mount(createFakeOidc(oidcUser({ sub: "user-9", roles: ["trader"], organization: ["acme"] }))).unmount();
    await waitFor(() => expect(tabOrganization()?.alias).toBe("acme"));
    const oidc = plainCallback();
    const view = mount(oidc, { path: CALLBACK });
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    view.unmount();

    mount(oidc, { path: "/wallet" });
    await settled("authenticated");
    expect(read("user")).toBe("Ana Novak / trader / globex-id");
  });

  it("goes on after the sign-in by name, without a third one", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockResolvedValue(
      oidcUser({ roles: ["trader"], organization: ["globex-id"], state: { returnTo: "/wallet", switchTo: { alias: "globex-id", name: "your organization" } } }),
    );
    mount(oidc, { path: CALLBACK });
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("user")).toBe("Ana Novak / trader / globex-id");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("goes on with the session it has when the second sign-in cannot start", async () => {
    const oidc = plainCallback();
    oidc.signinRedirect.mockRejectedValue(new Error("The identity provider cannot be reached"));
    mount(oidc, { path: CALLBACK });
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("user")).toBe("Ana Novak / trader / globex-id");
    expect(read("error")).toBe("");
  });
});

describe("a callback in a tab that did not ask for it", () => {
  // The sign-up mail link opened a new tab: the code is fine, the login state is in the other tab's storage.
  const FOREIGN = "/auth/callback?code=abc&state=other-tab";

  function foreignCallback() {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error("No matching state found in storage"));
    return oidc;
  }

  it("signs in once more, as a plain sign-in to the start page", async () => {
    const oidc = foreignCallback();
    mount(oidc, { path: FOREIGN, strict: true });
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    expect(oidc.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: "/" } });
    // No prompt and no organization scope: the identity provider's session answers it without a form.
    expect(Object.keys(oidc.signinRedirect.mock.lastCall?.[0] as object)).toEqual(["state"]);
    // The browser is on its way to the identity provider: no error page meanwhile.
    expect(read("status")).toBe("loading");
    expect(read("error")).toBe("");
  });

  it("shows the error when it happens again in the same tab", async () => {
    const oidc = foreignCallback();
    mount(oidc, { path: FOREIGN }).unmount();
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());

    mount(oidc, { path: FOREIGN });
    await settled("error");
    expect(read("error")).toBe("No matching state found in storage");
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
  });

  it.each([
    ["is turned off", ["getItem", "setItem"] as const],
    ["cannot keep that it tried", ["setItem"] as const],
  ])("shows the error when the tab's storage %s", async (_, refused) => {
    const oidc = foreignCallback();
    const spies = refused.map((method) => vi.spyOn(Storage.prototype, method).mockImplementation(refuseStorage));
    try {
      mount(oidc, { path: FOREIGN });
      await settled("error");
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("keeps an error answer of the identity provider on the error page", async () => {
    const oidc = foreignCallback();
    mount(oidc, { path: "/auth/callback?error=access_denied&state=other-tab" });
    await settled("error");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("keeps every other failure of a callback on the error page", async () => {
    const oidc = createFakeOidc();
    oidc.signinCallback.mockRejectedValue(new Error("invalid_grant"));
    mount(oidc, { path: FOREIGN });
    await settled("error");
    expect(read("error")).toBe("invalid_grant");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("reports a sign-in that cannot start", async () => {
    const oidc = foreignCallback();
    oidc.signinRedirect.mockRejectedValue(new Error("The identity provider cannot be reached"));
    mount(oidc, { path: FOREIGN });
    await settled("error");
    expect(read("error")).toBe("The identity provider cannot be reached");
  });
});

describe("a switch the identity provider refuses", () => {
  const SWITCH_CALLBACK = "/auth/callback?code=abc&state=switch";
  const intoGlobex = { returnTo: "/portfolio", switchTo: GLOBEX };
  const inAcme = (options: Parameters<typeof oidcUser>[0] = {}) => oidcUser({ roles: ["trader"], organization: ["acme"], ...options });

  /** The session in Acme and the callback of the switch to Globex, which stores and brings the given user, as the library does. */
  function switching(answer: User, before: User | null = inAcme()) {
    const oidc = createFakeOidc(before);
    oidc.signinCallback.mockImplementation(() => {
      oidc.user = answer;
      return Promise.resolve(answer);
    });
    return oidc;
  }

  it("keeps the old organization and names the one asked for when the token names none", async () => {
    // Keycloak asks a non-member for the password again and then leaves the organization's scope out.
    const before = inAcme();
    const oidc = switching(oidcUser({ state: intoGlobex }), before);
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("path")).toBe("/portfolio"));
    expect(read("user")).toBe("Ana Novak / trader / acme");
    expect(read("refused switch")).toBe("Globex");
    expect(oidc.user).toBe(before);
    expect(oidc.signinSilent).not.toHaveBeenCalled();
  });

  it("renews the old session when it ran out while the password was asked for", async () => {
    const oidc = switching(oidcUser({ state: intoGlobex }), inAcme({ expired: true }));
    const renewed = inAcme({ name: "Renewed" });
    oidc.signinSilent.mockImplementation(() => {
      oidc.user = renewed;
      return Promise.resolve(renewed);
    });
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("refused switch")).toBe("Globex"));
    expect(read("user")).toBe("Renewed / trader / acme");
    expect(oidc.signinSilent).toHaveBeenCalledOnce();
    expect(oidc.user).toBe(renewed);
  });

  it("stays in the new session, and still says so, when the old one cannot be renewed", async () => {
    const answer = oidcUser({ state: intoGlobex });
    const oidc = switching(answer, inAcme({ expired: true }));
    oidc.signinSilent.mockRejectedValue(refusal());
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("refused switch")).toBe("Globex"));
    expect(read("user")).toBe("Ana Novak /  / -");
    expect(oidc.user).toBe(answer);
  });

  it("says so also when no session was stored to go back to", async () => {
    const answer = oidcUser({ state: intoGlobex });
    const oidc = switching(answer, null);
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("refused switch")).toBe("Globex"));
    expect(read("user")).toBe("Ana Novak /  / -");
    expect(oidc.storeUser).not.toHaveBeenCalled();
  });

  it("moves into the organization asked for without a word when the token names it", async () => {
    const oidc = switching(oidcUser({ roles: ["trader"], organization: ["globex-id"], state: intoGlobex }));
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("path")).toBe("/portfolio"));
    expect(read("user")).toBe("Ana Novak / trader / globex-id");
    expect(read("refused switch")).toBe("");
    expect(oidc.storeUser).not.toHaveBeenCalled();
  });

  it("takes someone else who signed in instead as a new session, not as a refused switch", async () => {
    const oidc = switching(oidcUser({ sub: "someone-else", name: "Bo Kranjc", state: intoGlobex }));
    mount(oidc, { path: SWITCH_CALLBACK });

    await waitFor(() => expect(read("path")).toBe("/portfolio"));
    expect(read("user")).toBe("Bo Kranjc /  / -");
    expect(read("refused switch")).toBe("");
    expect(oidc.storeUser).not.toHaveBeenCalled();
  });

  describe("to an organization the identity provider does not know", () => {
    // What Keycloak sends for an alias it has no organization for.
    const unknown = (userState: unknown) =>
      new ErrorResponse({ error: "invalid_scope", error_description: "Invalid scopes: openid profile email chance-organization:globex-id", userState });
    const CALLBACK = "/auth/callback?error=invalid_scope&state=switch";

    it("keeps the session and names the organization asked for", async () => {
      const oidc = createFakeOidc(inAcme());
      const first = mount(oidc);
      await settled("authenticated");
      await press("log in to Globex");
      first.unmount();

      oidc.signinCallback.mockRejectedValue(unknown(intoGlobex));
      mount(oidc, { path: CALLBACK });

      await waitFor(() => expect(read("path")).toBe("/portfolio"));
      expect(read("user")).toBe("Ana Novak / trader / acme");
      expect(read("refused switch")).toBe("Globex");
    });

    it("shows the error page when no valid session is stored", async () => {
      const oidc = createFakeOidc(inAcme({ expired: true }));
      oidc.signinCallback.mockRejectedValue(unknown(intoGlobex));
      mount(oidc, { path: CALLBACK });
      await settled("error");
      expect(read("error")).toBe("Invalid scopes: openid profile email chance-organization:globex-id");
    });

    it("shows the error page for a sign-in that was no switch", async () => {
      const oidc = createFakeOidc(inAcme());
      oidc.signinCallback.mockRejectedValue(unknown({ returnTo: "/" }));
      mount(oidc, { path: CALLBACK });
      await settled("error");
      expect(read("refused switch")).toBe("");
    });
  });
});

describe("login and logout", () => {
  it("remembers the page to come back to, and only a page of the app", async () => {
    const oidc = createFakeOidc();
    mount(oidc);
    await settled("unauthenticated");
    await press("log in to the wallet");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/wallet" } });
    await press("log in elsewhere");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/" } });
    await press("log in");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/" } });
    // A plain sign-in sends the state alone: the scope is the client's default, and no prompt goes along.
    expect(oidc.signinRedirect.mock.calls.map(([args]) => Object.keys(args as object))).toEqual([["state"], ["state"], ["state"]]);
  });

  it("asks for one organization's scope when the login is for that organization, and keeps its name for the answer", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    await press("log in to Globex");
    // Only the alias and the name go into the login state, whatever else the organization brings.
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({
      state: { returnTo: "/portfolio", switchTo: GLOBEX },
      scope: "openid profile email chance-organization:globex-id",
    });
    expect(Object.keys(oidc.signinRedirect.mock.lastCall?.[0] as object)).toEqual(["state", "scope"]);
  });

  it("asks for the sign-up form when the login is for a new account", async () => {
    const oidc = createFakeOidc();
    mount(oidc);
    await settled("unauthenticated");
    await press("create an account");
    expect(oidc.signinRedirect).toHaveBeenLastCalledWith({ state: { returnTo: "/join" }, prompt: "create" });
    // No scope of its own: a new account has no organization to ask for.
    expect(Object.keys(oidc.signinRedirect.mock.lastCall?.[0] as object)).toEqual(["state", "prompt"]);
  });

  it("ends the session at the identity provider", async () => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    rememberPickerAsked("ana");
    mount(oidc);
    await settled("authenticated");
    expect(tabOrganization()?.alias).toBe("acme");
    await press("log out");
    expect(oidc.signoutRedirect).toHaveBeenCalledOnce();
    expect(oidc.removeUser).not.toHaveBeenCalled();
    // The next sign-in of this tab asks for the organization again, and may be somebody else's.
    expect(pickerAskedFor("ana")).toBe(false);
    expect(tabOrganization()).toBeNull();
  });

  it("still signs this tab out when the end-session request cannot start", async () => {
    const oidc = createFakeOidc(oidcUser());
    oidc.signoutRedirect.mockRejectedValue(new Error("offline"));
    mount(oidc);
    await settled("authenticated");
    await press("log out");
    await settled("unauthenticated");
    expect(oidc.removeUser).toHaveBeenCalledOnce();
  });

  it("drops the session for good when the API asks for it", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    await press("expire");
    await settled("unauthenticated");
    expect(read("notice")).toBe("Your session has ended. Sign in again to continue.");
    expect(oidc.removeUser).toHaveBeenCalledOnce();
  });
});

describe("tokens and renewal", () => {
  async function signedInWithExpiredToken() {
    const oidc = createFakeOidc(oidcUser({ sub: "first" }));
    mount(oidc);
    await settled("authenticated");
    oidc.user = oidcUser({ sub: "first", expired: true });
    return oidc;
  }

  it("hands out the stored access token while it is valid", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    await press("token");
    expect(read("answer")).toBe(oidc.user?.access_token);
    expect(oidc.signinSilent).not.toHaveBeenCalled();
  });

  it("renews a token that has run out, and gives null when that fails or no session is left", async () => {
    const oidc = await signedInWithExpiredToken();
    const fresh = oidcUser({ sub: "second" });
    oidc.signinSilent.mockResolvedValueOnce(fresh).mockRejectedValueOnce(refusal());
    await press("token");
    expect(read("answer")).toBe(fresh.access_token);
    await press("token");
    expect(read("answer")).toBe("null");
    oidc.user = null;
    await press("token");
    expect(read("answer")).toBe("null");
  });

  it("refreshes the session so a new role and tenant reach the app", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    expect(read("user")).toBe("Ana Novak /  / -");
    oidc.signinSilent.mockResolvedValue(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    await press("refresh");
    await waitFor(() => expect(read("answer")).toBe("true"));
    expect(read("user")).toBe("Ana Novak / trader / acme");
  });

  it("says false for a refresh that brings no user or fails, and keeps the session", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    oidc.signinSilent.mockResolvedValueOnce(null).mockRejectedValueOnce(refusal());
    await press("refresh");
    await waitFor(() => expect(read("answer")).toBe("false"));
    await press("refresh");
    await waitFor(() => expect(oidc.signinSilent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(read("answer")).toBe("false"));
    expect(read("status")).toBe("authenticated");
    expect(read("user")).toBe("Ana Novak /  / -");
  });

  // The realm rotates refresh tokens and refuses a reused one: two renewals at once would end the session.
  it("runs one renewal for token requests, a refresh and the expiring event that come together", async () => {
    const oidc = await signedInWithExpiredToken();
    const settle = heldRenewal(oidc);
    await press("token");
    await press("refresh");
    await press("token");
    act(() => oidc.emit.expiring());
    await waitFor(() => expect(oidc.signinSilent).toHaveBeenCalledOnce());
    await settle(oidcUser({ sub: "second", roles: ["trader"], organization: ["acme"] }));
    await waitFor(() => expect(read("user")).toBe("Ana Novak / trader / acme"));
    expect(oidc.signinSilent).toHaveBeenCalledOnce();
  });

  it("gives every waiting caller the same renewed token", async () => {
    const oidc = createFakeOidc(oidcUser({ sub: "first" }));
    const tokens: (string | null)[] = [];
    function Twice() {
      const auth = useAuth();
      return (
        <>
          <output aria-label="status">{auth.status}</output>
          <button onClick={() => void Promise.all([auth.getAccessToken(), auth.getAccessToken()]).then((both) => tokens.push(...both))}>twice</button>
        </>
      );
    }
    render(
      <MemoryRouter>
        <AuthProvider manager={oidc.client}>
          <Twice />
        </AuthProvider>
      </MemoryRouter>,
    );
    await settled("authenticated");
    oidc.user = oidcUser({ sub: "first", expired: true });
    const settle = heldRenewal(oidc);
    await press("twice");
    const fresh = oidcUser({ sub: "second" });
    await settle(fresh);
    await waitFor(() => expect(tokens).toEqual([fresh.access_token, fresh.access_token]));
    expect(oidc.signinSilent).toHaveBeenCalledOnce();
  });

  it("starts a new renewal once the last one is over, a failed one included", async () => {
    const oidc = await signedInWithExpiredToken();
    oidc.signinSilent.mockRejectedValueOnce(refusal()).mockResolvedValue(oidcUser({ sub: "second" }));
    await press("refresh");
    expect(read("answer")).toBe("false");
    await press("refresh");
    expect(read("answer")).toBe("true");
    await press("refresh");
    expect(oidc.signinSilent).toHaveBeenCalledTimes(3);
  });

  it("goes on renewing through a short outage, past the end of the token", async () => {
    useFakeClock();
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    oidc.signinSilent.mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => oidc.emit.expiring());
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(oidc.signinSilent.mock.calls.length).toBeGreaterThan(1);

    act(() => oidc.emit.expired());
    expect(read("status")).toBe("authenticated");

    oidc.signinSilent.mockResolvedValue(oidcUser({ name: "Renewed" }));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(read("status")).toBe("authenticated");
    expect(read("notice")).toBe("");
  });

  it("ends the session when the last try fails after the end of the token", async () => {
    useFakeClock();
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    oidc.signinSilent.mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => oidc.emit.expiring());
    act(() => oidc.emit.expired());
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(read("status")).toBe("unauthenticated");
    expect(read("notice")).toBe("Your session has ended. Sign in again to continue.");
    expect(oidc.signinSilent).toHaveBeenCalledTimes(6);
  });

  it("renews on the expiring event and keeps the session when that fails", async () => {
    const oidc = await signedInWithExpiredToken();
    oidc.signinSilent.mockRejectedValue(new Error("offline"));
    act(() => oidc.emit.expiring());
    await waitFor(() => expect(oidc.signinSilent).toHaveBeenCalledOnce());
    expect(read("status")).toBe("authenticated");
    expect(read("notice")).toBe("");
  });
});

describe("a renewal after another tab signed in to another organization", () => {
  const inAcme = (options: Parameters<typeof oidcUser>[0] = {}) => oidcUser({ roles: ["trader"], organization: ["acme"], ...options });
  /** Keycloak 26.8's answer to a tab in Acme then: this tab's organization without its role, and the other tab's. */
  const mixed = () => oidcUser({ organization: { globex: { groups: ["/trader"] }, acme: {} } });

  async function renewedTo(user: User) {
    const oidc = createFakeOidc(inAcme());
    const view = mount(oidc);
    await settled("authenticated");
    renewTo(oidc, user);
    await act(() => Promise.resolve(oidc.emit.expiring()));
    return { oidc, view };
  }

  it.each([
    ["both organizations", mixed()],
    ["the other one alone", oidcUser({ roles: ["trader"], organization: ["globex"] })],
  ])("says that this tab was left behind when the token names %s", async (_, user) => {
    const { oidc } = await renewedTo(user);
    await settled("moved");
    expect(read("user")).toBe("-");
    expect(read("error")).toBe("");
    // Never by itself: the other tab would then be left behind at its next renewal, and so on in turn.
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("still says so after a reload", async () => {
    const { oidc, view } = await renewedTo(mixed());
    await settled("moved");
    view.unmount();
    mount(oidc);
    await settled("moved");
  });

  it("knows the name of the organization once the memberships were read", async () => {
    const oidc = createFakeOidc(inAcme());
    mount(oidc);
    await settled("authenticated");
    nameTabOrganization({ alias: "globex", name: "Globex" });
    nameTabOrganization({ alias: "acme", name: "Acme Traders" });
    renewTo(oidc, mixed());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    await settled("moved");
    expect(read("moved from")).toBe("Acme Traders");
  });

  it("hands no request a token of the other organization, and ends no session for it", async () => {
    const { oidc } = await renewedTo(mixed());
    await settled("moved");
    await press("token");
    expect(read("answer")).toBe("401 unauthorized");
    expect(oidc.removeUser).not.toHaveBeenCalled();

    oidc.user = inAcme({ expired: true });
    await press("token");
    expect(read("answer")).toBe("401 unauthorized");
    await press("refresh");
    expect(read("status")).toBe("moved");
  });

  it("does not go back by itself either when its next renewal is refused", async () => {
    const { oidc } = await renewedTo(mixed());
    await settled("moved");
    oidc.signinSilent.mockRejectedValue(new ErrorResponse({ error: "invalid_grant", error_description: "Session doesn't have required client" }));
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    await settled("unauthenticated");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("goes on where it was when the other tab went back", async () => {
    const { oidc } = await renewedTo(mixed());
    await settled("moved");
    renewTo(oidc, inAcme());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    await settled("authenticated");
    expect(read("user")).toBe("Ana Novak / trader / acme");
  });

  it("takes a change of role in the same organization as it comes", async () => {
    await renewedTo(oidcUser({ roles: ["tenant-admin"], organization: ["acme"] }));
    await waitFor(() => expect(read("user")).toBe("Ana Novak / tenant-admin / acme"));
  });

  it("takes the first organization of a user who had none", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");
    renewTo(oidc, inAcme());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    expect(read("user")).toBe("Ana Novak / trader / acme");
    renewTo(oidc, mixed());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    expect(read("status")).toBe("moved");
  });

  describe("and the way back", () => {
    const back = { returnTo: "/portfolio", switchTo: { alias: "acme", name: "Acme Traders" } };

    async function comeBack(answer: User) {
      const { oidc, view } = await renewedTo(mixed());
      await settled("moved");
      view.unmount();
      oidc.signinCallback.mockImplementation(() => {
        oidc.user = answer;
        oidc.emit.loaded(answer);
        return Promise.resolve(answer);
      });
      mount(oidc, { path: "/auth/callback?code=abc&state=back" });
      await waitFor(() => expect(read("path")).toBe("/portfolio"));
    }

    it("is a sign-in by name", async () => {
      await comeBack(inAcme({ state: back }));
      expect(read("user")).toBe("Ana Novak / trader / acme");
    });

    it("does not end where it began for a user who is no member any more", async () => {
      await comeBack(oidcUser({ state: back }));
      expect(read("user")).toBe("Ana Novak /  / -");
      expect(read("refused switch")).toBe("Acme Traders");
    });
  });

  it("is not seen in a switch of this tab itself", async () => {
    const statuses: (string | null)[] = [];
    const answer = oidcUser({ roles: ["trader"], organization: ["globex-id"], state: { returnTo: "/portfolio", switchTo: GLOBEX } });
    const first = mount(createFakeOidc(inAcme()));
    await settled("authenticated");
    first.unmount();

    const oidc = createFakeOidc(inAcme());
    oidc.signinCallback.mockImplementation(async () => {
      oidc.user = answer;
      act(() => oidc.emit.loaded(answer));
      statuses.push(read("status"));
      return Promise.resolve(answer);
    });
    mount(oidc, { path: "/auth/callback?code=abc&state=switch" });
    await waitFor(() => expect(read("path")).toBe("/portfolio"));
    expect(read("user")).toBe("Ana Novak / trader / globex-id");
    expect(statuses).toEqual(["authenticated"]);
    renewTo(oidc, oidcUser({ roles: ["trader"], organization: ["globex-id"] }));
    await act(() => Promise.resolve(oidc.emit.expiring()));
    expect(read("status")).toBe("authenticated");
  });
});

describe("a page that Back brings out of the back-forward cache", () => {
  const inAcme = () => oidcUser({ roles: ["trader"], organization: ["acme"] });
  const inGlobex = (options: Parameters<typeof oidcUser>[0] = {}) => oidcUser({ roles: ["trader"], organization: ["globex-id"], ...options });
  const comeBack = (persisted = true) => act(() => Promise.resolve(window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }))));

  beforeEach(() => vi.mocked(reloadPage).mockClear());

  /** The page was left in Acme; meanwhile another page of the same tab changed what the tab keeps. */
  async function leftInAcme(user: User | null, organization: string | null) {
    const oidc = createFakeOidc(inAcme());
    mount(oidc);
    await settled("authenticated");
    oidc.user = user;
    rememberTabOrganization(organization === null ? null : { alias: organization, name: null });
    return oidc;
  }

  it.each([
    ["switched the organization", inGlobex(), "globex-id"],
    ["signed out", null, null],
    ["signed somebody else in", oidcUser({ sub: "user-2", roles: ["trader"], organization: ["acme"] }), "acme"],
  ])("shows nothing of the old session and loads again when the tab has %s since", async (_, user, organization) => {
    await leftInAcme(user, organization);
    await comeBack();
    expect(reloadPage).toHaveBeenCalledOnce();
    expect(read("status")).toBe("loading");
    expect(read("user")).toBe("-");
  });

  it("sends no request into the new organization in the moment before", async () => {
    await leftInAcme(inGlobex(), "globex-id");
    await press("token");
    await waitFor(() => expect(read("answer")).toBe("401 unauthorized"));
  });

  it("goes on as it was in the same organization, with a newer token too", async () => {
    await leftInAcme(inAcme(), "acme");
    await comeBack();
    expect(read("user")).toBe("Ana Novak / trader / acme");
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("is left alone when it was loaded and not brought back", async () => {
    await leftInAcme(inGlobex(), "globex-id");
    await comeBack(false);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("loads the sign-in page again for a tab that is signed in by now", async () => {
    const oidc = createFakeOidc(null);
    mount(oidc);
    await settled("unauthenticated");
    await comeBack();
    expect(reloadPage).not.toHaveBeenCalled();
    oidc.user = inAcme();
    await comeBack();
    expect(reloadPage).toHaveBeenCalledOnce();
  });
});

describe("a refused renewal", () => {
  const inAcme = (options: Parameters<typeof oidcUser>[0] = {}) => oidcUser({ roles: ["trader"], organization: ["acme"], ...options });
  const ENDED = "Your session has ended. Sign in again to continue.";
  const target = { alias: "acme", name: "your organization" };
  /** The sign-in the app tries on its own: for this tab's organization, answered by the identity provider without a page. */
  const byItself = (returnTo: string) => ({
    state: { returnTo, switchTo: target, silent: true },
    scope: "openid profile email chance-organization:acme",
    prompt: "none",
    redirectMethod: "replace",
  });

  /** A session in Acme whose refresh token is refused from now on. */
  async function refusedIn(path: string) {
    const oidc = createFakeOidc(inAcme());
    oidc.signinSilent.mockRejectedValue(refusal());
    const view = mount(oidc, { path });
    await settled("authenticated");
    return { oidc, view };
  }

  /** The browser back from that sign-in, with a user or an error of the identity provider. */
  function comeBack(oidc: FakeOidc, answer: User | ErrorResponse) {
    oidc.signinCallback.mockImplementation(() => {
      if (answer instanceof Error) return Promise.reject(answer);
      oidc.user = answer;
      return Promise.resolve(answer);
    });
    return mount(oidc, { path: "/auth/callback?state=silent" });
  }
  const signedInByItself = () => inAcme({ state: { returnTo: "/wallet", switchTo: target, silent: true } });
  const loginRequired = () => new ErrorResponse({ error: "login_required", userState: { returnTo: "/wallet", switchTo: target, silent: true } });

  it("leaves the page alone until the token ends, then signs in once by itself and comes back to it", async () => {
    const { oidc } = await refusedIn("/wallet?tab=withdraw");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    expect(read("status")).toBe("authenticated");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();

    act(() => oidc.emit.expired());
    expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(byItself("/wallet?tab=withdraw"));
    expect(read("status")).toBe("loading");
  });

  it("does so at start as well, for a stored session that has run out", async () => {
    const oidc = createFakeOidc(inAcme());
    mount(oidc, { path: "/wallet" }).unmount();
    await waitFor(() => expect(sessionStorage).toHaveLength(1));
    oidc.user = inAcme({ expired: true });
    oidc.signinSilent.mockRejectedValue(refusal());
    mount(oidc, { path: "/wallet", strict: true });
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledExactlyOnceWith(byItself("/wallet")));
    expect(read("status")).toBe("loading");
  });

  it("starts one sign-in when a request and the end of the token meet", async () => {
    const { oidc } = await refusedIn("/wallet");
    oidc.user = inAcme({ expired: true });
    await press("token");
    expect(read("answer")).toBe("null");
    await press("expire");
    act(() => oidc.emit.expired());
    await press("expire");
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(oidc.removeUser).not.toHaveBeenCalled();
    expect(read("status")).toBe("loading");
  });

  it("goes on after the sign-in, and does not try a second one when the next renewal is refused as well", async () => {
    const { oidc, view } = await refusedIn("/wallet");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    view.unmount();

    comeBack(oidc, signedInByItself());
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("user")).toBe("Ana Novak / trader / acme");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    await settled("unauthenticated");
    expect(read("notice")).toBe(ENDED);
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
  });

  it.each([
    ["a renewal that worked", () => inAcme({ state: { returnTo: "/wallet", switchTo: target, silent: true } }), true],
    ["a sign-in of the user", () => inAcme({ state: { returnTo: "/wallet", switchTo: target } }), false],
  ])("may try again after %s", async (_, answer, renews) => {
    const { oidc, view } = await refusedIn("/wallet");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    view.unmount();

    comeBack(oidc, answer());
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    if (renews) {
      renewTo(oidc, inAcme());
      await act(() => Promise.resolve(oidc.emit.expiring()));
      oidc.signinSilent.mockRejectedValue(refusal());
    }
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    expect(oidc.signinRedirect).toHaveBeenCalledTimes(2);
  });

  it("ends in the sign-in page, at the same address, when the identity provider has no session either", async () => {
    const oidc = createFakeOidc(inAcme({ expired: true }));
    comeBack(oidc, loginRequired());
    await settled("unauthenticated");
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("notice")).toBe(ENDED);
    expect(oidc.user).toBeNull();
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("ends in the sign-in page, too, when the browser has somebody else's session by now", async () => {
    const { oidc, view } = await refusedIn("/wallet");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    view.unmount();

    comeBack(oidc, oidcUser({ sub: "user-2", name: "Bor Kos", roles: ["trader"], organization: ["acme"], state: { returnTo: "/wallet", switchTo: target, silent: true } }));
    await settled("unauthenticated");
    await waitFor(() => expect(read("path")).toBe("/wallet"));
    expect(read("notice")).toBe(ENDED);
    expect(oidc.user).toBeNull();
    expect(tabOrganization()).toBeNull();
  });

  it("ends in the sign-in page when the sign-in cannot start", async () => {
    const { oidc } = await refusedIn("/wallet");
    oidc.signinRedirect.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    await settled("unauthenticated");
    expect(read("notice")).toBe(ENDED);
    expect(oidc.removeUser).toHaveBeenCalledOnce();
  });

  it("never tries without storage, where nothing would stop the second time", async () => {
    const { oidc } = await refusedIn("/wallet");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuseStorage);
    try {
      act(() => oidc.emit.expired());
      await settled("unauthenticated");
    } finally {
      spy.mockRestore();
    }
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
  });

  it("is not what an outage is: the page does not go to an identity provider that is away", async () => {
    const { oidc } = await refusedIn("/wallet");
    oidc.signinSilent.mockResolvedValue(null);
    await act(() => Promise.resolve(oidc.emit.expiring()));
    act(() => oidc.emit.expired());
    await settled("unauthenticated");
    expect(oidc.signinRedirect).not.toHaveBeenCalled();
    expect(oidc.removeUser).not.toHaveBeenCalled();
  });
});

describe("a renewed token without the role", () => {
  // Keycloak's answer to a session of the plain scope whose user has joined a second organization since.
  const roleless = (options: Parameters<typeof oidcUser>[0] = {}) => oidcUser({ organization: { acme: {} }, ...options });

  async function renewedWithout() {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    const view = mount(oidc, { path: "/portfolio" });
    await settled("authenticated");
    renewTo(oidc, roleless());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    await waitFor(() => expect(oidc.signinRedirect).toHaveBeenCalledOnce());
    return { oidc, view };
  }

  it("gets it back by one sign-in by name, without a word", async () => {
    const { oidc } = await renewedWithout();
    expect(oidc.signinRedirect.mock.lastCall?.[0]).toMatchObject({ state: { returnTo: "/portfolio" }, scope: "openid profile email chance-organization:acme", prompt: "none" });
    expect(read("status")).toBe("loading");
  });

  it("does not show the page without the role when the renewal is reported twice", async () => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    mount(oidc, { path: "/portfolio" });
    await settled("authenticated");
    // Once by the event of the library, once by the refresh that asked for it.
    renewTo(oidc, roleless());
    await press("refresh");
    await waitFor(() => expect(read("answer")).toBe("true"));
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
    expect(read("status")).toBe("loading");
  });

  it.each([
    ["the sign-in brings none either", () => Promise.resolve(roleless({ state: { returnTo: "/portfolio", switchTo: { alias: "acme", name: "Acme" }, silent: true } }))],
    ["the identity provider would ask for something", () => Promise.reject(new ErrorResponse({ error: "login_required", userState: { returnTo: "/portfolio", silent: true } }))],
  ])("goes on without the role when %s, and asks no more", async (_, answer) => {
    const { oidc, view } = await renewedWithout();
    view.unmount();
    oidc.signinCallback.mockImplementation(answer);
    mount(oidc, { path: "/auth/callback?state=silent" });
    await waitFor(() => expect(read("path")).toBe("/portfolio"));
    expect(read("user")).toBe("Ana Novak /  / acme");
    await act(() => Promise.resolve(oidc.emit.expiring()));
    expect(read("user")).toBe("Ana Novak /  / acme");
    expect(oidc.signinRedirect).toHaveBeenCalledOnce();
  });

  it("goes on without the role when the sign-in cannot start", async () => {
    const oidc = createFakeOidc(oidcUser({ roles: ["trader"], organization: ["acme"] }));
    mount(oidc, { path: "/portfolio" });
    await settled("authenticated");
    oidc.signinRedirect.mockRejectedValue(new TypeError("Failed to fetch"));
    renewTo(oidc, roleless());
    await act(() => Promise.resolve(oidc.emit.expiring()));
    await waitFor(() => expect(read("user")).toBe("Ana Novak /  / acme"));
  });
});

describe("events of the OIDC library", () => {
  it("follow a loaded user, a removed user and a token that ran out", async () => {
    const oidc = createFakeOidc(oidcUser());
    mount(oidc);
    await settled("authenticated");

    act(() => oidc.emit.loaded(oidcUser({ name: "Renewed", roles: ["tenant-admin"], organization: ["acme"] })));
    expect(read("user")).toBe("Renewed / tenant-admin / acme");

    act(() => oidc.emit.expired());
    expect(read("status")).toBe("unauthenticated");
    expect(read("notice")).toBe("Your session has ended. Sign in again to continue.");

    act(() => oidc.emit.loaded(oidcUser()));
    expect(read("status")).toBe("authenticated");

    act(() => oidc.emit.unloaded());
    expect(read("status")).toBe("unauthenticated");
    expect(read("notice")).toBe("");
  });

  it("are unsubscribed when the provider goes away", async () => {
    const oidc = createFakeOidc();
    const view = mount(oidc);
    await settled("unauthenticated");
    expect(oidc.subscribed()).toEqual({ loaded: 1, unloaded: 1, expired: 1, expiring: 1 });
    view.unmount();
    expect(oidc.subscribed()).toEqual({ loaded: 0, unloaded: 0, expired: 0, expiring: 0 });
  });
});

describe("useAuth", () => {
  it("needs the provider", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(() => render(<Panel />, { wrapper: MemoryRouter })).toThrow("useAuth must be used inside <AuthProvider>");
    } finally {
      quiet.mockRestore();
    }
  });
});
