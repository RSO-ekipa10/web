import { Link } from "react-router";
import { LINK_TYPE_LABELS } from "../../api/markets";
import type { SharedMarket } from "../../api/markets";
import type { SwitchTarget } from "../../auth/organization-switch";
import { useSignIn } from "../../auth/use-sign-in";
import { SignInStalled } from "../../components/SignInStalled";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { useOrganizations } from "../../organizations/OrganizationsContext";
import { SHARE_PATH } from "../../share/link";
import { MarketStatusPill } from "../markets/MarketVisuals";

/** All that the lookup tells of the market; prices and the rest are for members. */
export function SharedMarketDetails({ shared: { market, organization, linkType } }: { shared: SharedMarket }) {
  return (
    <dl className="details">
      <dt>Organization</dt>
      <dd>{organization.name ?? "Not named"}</dd>
      <dt>Status</dt>
      <dd>
        <MarketStatusPill market={{ ...market, outcome: null }} />
      </dd>
      <dt>Trading closes</dt>
      <dd>
        <Time value={market.closeTime} />
      </dd>
      <dt>This link is for</dt>
      <dd>{LINK_TYPE_LABELS[linkType]}</dd>
    </dl>
  );
}

/** Sign in or create an account, and come back to the link. */
export function SignInForLink() {
  const { signIn, failed } = useSignIn();
  return (
    <>
      {failed ? <SignInStalled /> : null}
      <div className="actions">
        <button type="button" className="button" onClick={() => signIn(SHARE_PATH)}>
          Sign in
        </button>
        <button type="button" className="button button-quiet" aria-describedby="share-sign-up-note" onClick={() => signIn(SHARE_PATH, { create: true })}>
          Create account
        </button>
      </div>
      {/* The new tab of the mail link has neither the sign-in nor the token of this one. */}
      <p id="share-sign-up-note" className="hint">
        A new account gets a mail with a link to confirm its e-mail address. If that link opens a new tab, open the share link there once more.
      </p>
    </>
  );
}

/** For a member whose session is elsewhere. The switch comes back to the link, which then opens the market. */
export function SwitchForLink({ organization: { alias, name } }: { organization: SwitchTarget }) {
  const { signIn, failed } = useSignIn();
  const { identityPending } = useOrganizations();
  return (
    <>
      <p>You are a member of {name}, but your session is not in it. Switch to it to open the market.</p>
      {failed ? <SignInStalled /> : null}
      {identityPending ? <StatusMessage>Your newest organization is still being set up at the identity provider; you can switch in a moment.</StatusMessage> : null}
      <div className="actions">
        <button type="button" className="button" disabled={identityPending} onClick={() => signIn(SHARE_PATH, { organization: { alias, name } })}>
          Switch to {name}
        </button>
      </div>
    </>
  );
}

export const OpenMarket = ({ marketId }: { marketId: string }) => (
  <div className="actions">
    <Link className="button" to={`/markets/${marketId}`}>
      Open the market
    </Link>
  </div>
);

/** A balance belongs to one organization, which surprises whoever comes from another one. */
export const CreditsHint = ({ organization }: { organization: string }) => (
  <p className="hint">
    You trade with the credits you have in {organization}; what you hold in another organization stays there. Add credits in <Link to="/wallet">your wallet</Link>.
  </p>
);
