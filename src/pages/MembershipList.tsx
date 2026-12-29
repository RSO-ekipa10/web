import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { MEMBER_ROLE_LABELS } from "../api/tenants";
import type { MyOrganization } from "../api/tenants";
import { useSignIn } from "../auth/use-sign-in";
import { ProblemDisplay } from "../components/ProblemDisplay";
import { SignInStalled } from "../components/SignInStalled";
import { StatusMessage } from "../components/StatusMessage";
import { Time } from "../components/Time";
import type { JoinedState } from "../organizations/joined";
import { useOrganizations } from "../organizations/OrganizationsContext";
import { readyPath } from "../share/link";

const PENDING_NOTE = "Your newest organization is still being set up at the identity provider. Switching works again in a moment; the list checks by itself.";
const STOPPED_NOTE = "Your newest organization is still being set up at the identity provider, which takes longer than usual.";

/**
 * Every membership with the role in it; the session's one is marked and any other is a sign-in away, a suspended one
 * too: its members can still read and withdraw there (ADR-066).
 */
export function MembershipList({ current }: { current: MyOrganization | null }) {
  const { signIn, failed } = useSignIn();
  const { organizations, identityPending, stoppedWaiting, error, reload } = useOrganizations();

  if (organizations.length === 0) {
    if (!error) return null;
    return (
      <>
        <ProblemDisplay error={error} heading="Your organizations could not be loaded" />
        <button type="button" className="button button-quiet" onClick={reload}>
          Try again
        </button>
      </>
    );
  }
  return (
    <section aria-labelledby="your-organizations">
      <h2 id="your-organizations">Your organizations</h2>
      {identityPending ? <StatusMessage>{stoppedWaiting ? STOPPED_NOTE : PENDING_NOTE}</StatusMessage> : null}
      {stoppedWaiting ? (
        <button type="button" className="button button-quiet" onClick={reload}>
          Read the list again
        </button>
      ) : null}
      {failed ? <SignInStalled /> : null}
      <div className="table-wrap">
        <table aria-labelledby="your-organizations">
          <thead>
            <tr>
              <th scope="col">Organization</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              <th scope="col">Joined</th>
              <th scope="col">
                <span className="sr-only">Session</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {organizations.map((organization) => (
              <tr key={organization.alias}>
                <th scope="row">
                  {organization.name} <span className="hint">{organization.slug}</span>
                </th>
                <td data-label="Role">{MEMBER_ROLE_LABELS[organization.role]}</td>
                <td data-label="Status">
                  {organization.status === "suspended" ? <strong className="pill pill-suspended">Suspended</strong> : <span className="pill pill-active">Active</span>}
                </td>
                <td data-label="Joined">
                  <Time value={organization.joinedAt} />
                </td>
                <td>
                  {organization.alias === current?.alias ? (
                    <span className="pill pill-current">Current</span>
                  ) : (
                    <button
                      type="button"
                      className="button button-quiet"
                      aria-label={`Switch to ${organization.name}`}
                      disabled={identityPending}
                      onClick={() => signIn("/profile", { organization })}
                    >
                      Switch
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * After a join or a new organization the token still names the old organization, or none. Once the identity provider
 * has the membership the session moves into it by itself; a repeated join changes nothing, and one the list could not
 * tell apart from a repeat may not either, so those only offer the switch.
 */
export function SwitchToNew({ joined, current }: { joined: JoinedState; current: MyOrganization | null }) {
  const { signIn, failed } = useSignIn();
  const { organizations, identityPending } = useOrganizations();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Taken at mount: the effect marks the entry as moved, and this page keeps saying it moves until the sign-in leaves.
  const [fresh] = useState(joined.moved !== true);
  // StrictMode runs effects twice and the replace below runs this one again; a second sign-in would race the first.
  const asked = useRef(false);
  const [cameBack, setCameBack] = useState(false);
  const target = organizations.find((organization) => organization.tenantId === joined.tenantId);
  const returnTo = target && joined.marketId ? readyPath(target.alias, joined.marketId) : "/profile";
  const elsewhere = target !== undefined && target.alias !== current?.alias;
  // Into a suspended organization only on request: the session would land where nothing can be changed.
  const moveTo = elsewhere && target.status !== "suspended" && fresh && joined.already === false && !identityPending ? target : null;

  useEffect(() => {
    if (moveTo === null || asked.current) return;
    asked.current = true;
    // Back to this entry, or a reload of it, would otherwise move the session again after the user switched away.
    void navigate(pathname, { replace: true, state: { joined: { ...joined, moved: true } } });
    signIn(returnTo, { organization: moveTo });
  }, [joined, signIn, moveTo, navigate, pathname, returnTo]);

  useEffect(() => {
    // From the back-forward cache the page comes back as it was left: still moving, with no sign-in under way.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setCameBack(true);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  if (!elsewhere) return null;
  if (identityPending) return <StatusMessage>{`${target.name} is still being set up at the identity provider; you can switch to it in a moment.`}</StatusMessage>;
  if (moveTo !== null && !cameBack && !failed) return <StatusMessage>{`Moving you into ${target.name}...`}</StatusMessage>;
  return (
    <>
      {failed ? <SignInStalled /> : null}
      <div className="actions">
        <button type="button" className="button" onClick={() => signIn(returnTo, { organization: target })}>
          Switch to {target.name}
        </button>
      </div>
    </>
  );
}
