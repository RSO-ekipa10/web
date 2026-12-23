import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PENDING_MAX_WAITS, PENDING_WAIT_MS } from "../src/pages/use-me";
import { useFakeClock } from "./support/clock";
import { contractHandler, problem, reply, unauthorized, unavailable } from "./support/contract";
import { createFakeOidc } from "./support/fake-oidc";
import { INVITE_CODE, me, newcomerOidc, platformAdminOidc, quietHandlers, TENANT_ID, traderOidc, USER_ID } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

beforeEach(() => server.use(...quietHandlers()));

/** The value next to a term of the details list. */
const definition = (term: string): string => screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent ?? "";

/** GET /v1/me answering these, one per read, the last one again and again; a function makes an error answer. */
function meAnswers(...answers: ((() => Response) | ReturnType<typeof me>)[]) {
  let reads = 0;
  server.use(
    contractHandler("getMe", () => {
      const answer = answers[Math.min(reads++, answers.length - 1)];
      return typeof answer === "function" ? answer() : reply(200, answer);
    }),
  );
  return () => reads;
}

describe("profile", () => {
  it("shows the user, the tenant and the role", async () => {
    meAnswers(me());
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await screen.findByText(USER_ID)).toBeInTheDocument();
    // Without the membership list the id is all there is to show.
    expect(definition("Organization")).toBe(TENANT_ID);
    expect(definition("Role in the organization")).toBe("Trader");
    expect(screen.queryByText("Platform role")).not.toBeInTheDocument();
  });

  it("points a user without a tenant to the invite code, and names a platform admin's role", async () => {
    meAnswers(me({ tenantId: null, role: null, tokenTenantId: null }));
    renderApp({ user: newcomerOidc(), path: "/profile" });
    expect(await screen.findByRole("link", { name: "join an organization" })).toHaveAttribute("href", "/join");
    expect(definition("Role in the organization")).toBe("None");
  });

  it("names the platform role of a platform admin, and offers no join or new organization, which are closed to it", async () => {
    meAnswers(me({ tenantId: null, role: null, tokenTenantId: null }));
    renderApp({ user: platformAdminOidc(), path: "/profile" });
    expect(await screen.findByText("Platform role")).toBeInTheDocument();
    expect(definition("Organization")).toBe("None. Platform admins run the platform and are not members of organizations.");
    expect(screen.queryByRole("link", { name: "join an organization" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "create your own" })).not.toBeInTheDocument();
  });

  it("waits while the identity provider catches up, then renews the session once and reads again", async () => {
    useFakeClock();
    const reads = meAnswers(me({ identityPending: true, tokenNeedsRefresh: true }), me({ tokenNeedsRefresh: true }), me());
    const oidc = createFakeOidc(traderOidc());
    renderApp({ oidc, path: "/profile" });

    expect(await screen.findByText(/being set up at the identity provider/)).toBeInTheDocument();
    expect(oidc.signinSilent).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(PENDING_WAIT_MS));

    await waitFor(() => expect(reads()).toBe(3));
    expect(oidc.signinSilent).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("gives up waiting after a while and offers to check again", async () => {
    useFakeClock();
    const reads = meAnswers(me({ identityPending: true }));
    renderApp({ user: traderOidc(), path: "/profile" });
    await screen.findByText(/being set up/);

    for (let wait = 0; wait < PENDING_MAX_WAITS; wait++) await act(() => vi.advanceTimersByTimeAsync(PENDING_WAIT_MS));

    expect(await screen.findByText(/has not caught up yet/)).toBeInTheDocument();
    expect(reads()).toBe(PENDING_MAX_WAITS + 1);
    await act(() => vi.advanceTimersByTimeAsync(PENDING_WAIT_MS * 3));
    expect(reads()).toBe(PENDING_MAX_WAITS + 1);

    await typing().click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(reads()).toBe(PENDING_MAX_WAITS + 2));
  });

  it("says so when the renewed session still differs, and renews again on request", async () => {
    meAnswers(me({ tokenNeedsRefresh: true }));
    const oidc = createFakeOidc(traderOidc());
    renderApp({ oidc, path: "/profile" });

    expect(await screen.findByText(/does not show your latest tenant or role/)).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Refresh your session" }));
    await waitFor(() => expect(oidc.signinSilent).toHaveBeenCalledTimes(2));
  });

  it("shows a 503 with its wait, and recovers on a second try", async () => {
    meAnswers(() => unavailable("identity_provider_unavailable", 7), me());
    renderApp({ user: traderOidc(), path: "/profile" });

    expect(await screen.findByText("Your profile could not be loaded")).toBeInTheDocument();
    expect(screen.getByText("Try again in about 7 seconds.")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(USER_ID)).toBeInTheDocument();
  });

  it("ends the session on a 401 that the renewal does not cure", async () => {
    meAnswers(unauthorized);
    const oidc = createFakeOidc(traderOidc());
    renderApp({ oidc, path: "/profile" });
    await waitFor(() => expect(oidc.removeUser).toHaveBeenCalled());
  });
});

describe("join", () => {
  async function submit(code: string) {
    const user = typing();
    await user.type(await screen.findByLabelText("Invite code"), code);
    // Held until the memberships are read.
    const button = screen.getByRole("button", { name: "Join" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
  }

  it("accepts the invite code and opens the profile, which waits for the identity provider", async () => {
    const sent: unknown[] = [];
    server.use(
      contractHandler("acceptInviteCode", ({ body }) => {
        sent.push(body);
        return reply(200, { tenantId: TENANT_ID, role: "trader" });
      }),
    );
    meAnswers(me({ identityPending: true }));
    renderApp({ user: newcomerOidc(), path: "/join" });

    await submit(`  ${INVITE_CODE} `);

    // The list of memberships does not have it yet, so the name is not known.
    expect(await screen.findByText("You joined the organization as Trader.")).toBeInTheDocument();
    expect(await screen.findByText(/being set up at the identity provider/)).toBeInTheDocument();
    expect(sent).toEqual([{ code: INVITE_CODE }]);
  });

  it("refuses a code of the wrong length before any request", async () => {
    renderApp({ user: newcomerOidc(), path: "/join" });
    await submit("short");
    expect(await screen.findByText(/An invite code has 16 to 128 characters/)).toBeInTheDocument();
    expect(screen.getByLabelText("Invite code")).toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    [404, "invite_not_found", "Check the code for typing mistakes"],
    [410, "invite_expired", "Ask the admin of the organization for a new invite code."],
  ])("says what to do after a %i", async (status, code, advice) => {
    server.use(contractHandler("acceptInviteCode", () => reply(status, problem(status, status === 404 ? "Not Found" : "Gone", { code, detail: "The invite cannot be used" }))));
    renderApp({ user: newcomerOidc(), path: "/join" });

    await submit(INVITE_CODE);

    expect(await screen.findByText("You could not join")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(advice))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
    // The service's detail says it; the reason phrase of the status adds nothing.
    expect(screen.getByRole("alert")).toHaveTextContent("The invite cannot be used");
    expect(screen.getByRole("alert")).not.toHaveTextContent(status === 404 ? "Not Found" : "Gone");
  });

  it("says that the invites of a suspended organization work again once it is reactivated", async () => {
    server.use(
      contractHandler("acceptInviteCode", () =>
        reply(403, problem(403, "Forbidden", { code: "tenant_suspended", detail: "The organization is suspended by the platform operator" })),
      ),
    );
    renderApp({ user: newcomerOidc(), path: "/join" });

    await submit(INVITE_CODE);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You could not join");
    expect(alert).toHaveTextContent("The organization is suspended by the platform operator");
    expect(alert).not.toHaveTextContent("Forbidden");
    expect(screen.getByText("Invites to a suspended organization work again once the platform operator reactivates it.")).toBeInTheDocument();
  });

  it("shows a 503 with its wait", async () => {
    server.use(contractHandler("acceptInviteCode", () => unavailable("identity_provider_unavailable", 3)));
    renderApp({ user: newcomerOidc(), path: "/join" });
    await submit(INVITE_CODE);
    expect(await screen.findByText("Try again in about 3 seconds.")).toBeInTheDocument();
  });
});
