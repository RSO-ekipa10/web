import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { linkRefusalOf, lookupSharedMarket } from "../../api/markets";
import type { LinkRefusal, SharedMarket } from "../../api/markets";
import { joinByShareLink } from "../../api/tenants";
import type { ShareJoinResponse } from "../../api/tenants";
import type { ApiClient } from "../../api/types";
import { hasAnyRole } from "../../auth/access";
import { useAuth } from "../../auth/AuthContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { useDocumentTitle } from "../../lib/use-document-title";
import { currentOrganization, useOrganizations } from "../../organizations/OrganizationsContext";
import { useShareToken } from "../../share/ShareLinkContext";
import { tradingEnded } from "../markets/wording";
import { JoinByLink } from "./JoinByLink";
import { CreditsHint, OpenMarket, SharedMarketDetails, SignInForLink, SwitchForLink } from "./parts";

type Answer =
  | { kind: "shown"; shared: SharedMarket }
  /** A link for members, and the caller is one in another organization than the session's. */
  | { kind: "member"; membership: ShareJoinResponse }
  | { kind: "refused"; refusal: LinkRefusal }
  /** One answer for a link that never existed, expired or was revoked. */
  | { kind: "gone" }
  | { kind: "failed"; error: unknown };

function failureOf(error: unknown): Answer {
  return error instanceof ApiError && error.status === 404 ? { kind: "gone" } : { kind: "failed", error };
}

/**
 * markets knows the organization of the token and no other membership, so its refusal of a members' link leaves open
 * whether the caller is a member. tenants knows: for such a link the join writes nothing and answers with the membership
 * or 403. Names would not do to find it in the user's list, since two organizations can have the same one.
 */
async function openLink(api: ApiClient, token: string, signal: AbortSignal): Promise<Answer> {
  let refusal: LinkRefusal | null;
  try {
    return { kind: "shown", shared: await lookupSharedMarket(api, token, signal) };
  } catch (error) {
    refusal = linkRefusalOf(error);
    if (refusal === null) return failureOf(error);
  }
  if (!refusal.next.includes("switch_organization")) return { kind: "refused", refusal };
  try {
    return { kind: "member", membership: await joinByShareLink(api, token, signal) };
  } catch (error) {
    return error instanceof ApiError && error.status === 403 ? { kind: "refused", refusal } : failureOf(error);
  }
}

/**
 * The page a share link opens, with or without a session: what the link shows of its market
 * (POST /v1/shared-markets/lookup), and the one thing the visitor can do next.
 */
export function SharePage() {
  // The route table's title reaches this page only with a session.
  useDocumentTitle("Shared market");
  const token = useShareToken();
  return <section className="content-narrow">{token === null ? <NoLink /> : <OpenedLink key={token} token={token} />}</section>;
}

function NoLink() {
  return (
    <>
      <h1>This page needs a share link</h1>
      <p role="alert">The address has no share link, or only a part of one.</p>
      <p>Open the link again as you received it. If it was cut off, ask the person who sent it to send it once more.</p>
    </>
  );
}

function OpenedLink({ token }: { token: string }) {
  const api = useApi();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void openLink(api, token, controller.signal).then((next) => {
      if (!controller.signal.aborted) setAnswer(next);
    });
    return () => controller.abort();
  }, [api, token, round]);

  switch (answer?.kind) {
    case undefined:
      return (
        <>
          <h1>Shared market</h1>
          <StatusMessage>Opening the link...</StatusMessage>
        </>
      );
    case "shown":
      return (
        <>
          <h1>{answer.shared.market.question}</h1>
          <SharedMarketDetails shared={answer.shared} />
          <NextStep shared={answer.shared} token={token} />
        </>
      );
    case "member":
      return (
        <>
          <h1>This market is in {answer.membership.name}</h1>
          <SwitchForLink organization={answer.membership} />
        </>
      );
    case "refused":
      return <Refused refusal={answer.refusal} />;
    case "gone":
      return (
        <>
          <h1>This link does not work</h1>
          <p role="alert">It has expired, it was taken back, or it was copied incompletely.</p>
          <p>Ask the person who sent it for a new link.</p>
        </>
      );
    case "failed":
      return (
        <>
          <h1>Shared market</h1>
          <ProblemDisplay error={answer.error} heading="The link could not be opened" />
          <button
            type="button"
            className="button"
            onClick={() => {
              setAnswer(null);
              setRound((value) => value + 1);
            }}
          >
            Try again
          </button>
        </>
      );
  }
}

const NO_JOIN = "Platform admins run the platform and do not join organizations. Sign in with another account to open the market.";

function NextStep({ shared: { market, organization, next }, token }: { shared: SharedMarket; token: string }) {
  const { user } = useAuth();
  const { organizations, loading, error, reload } = useOrganizations();
  const membership = currentOrganization(organizations, organization.alias);
  const name = organization.name ?? membership?.name ?? "the organization";
  const trading = market.status === "open" && !tradingEnded(market);

  if (next.includes("sign_in") || user === null) {
    return (
      <>
        <p>{trading ? "Sign in to trade in this market." : "Trading in this market has ended. Sign in to see how it went."}</p>
        <SignInForLink />
      </>
    );
  }
  if (user.tenantId === organization.alias) {
    // An open market without "trade" is one of a suspended organization; for any other market the list has to tell.
    const suspended = (market.status === "open" && !next.includes("trade")) || membership?.status === "suspended";
    return (
      <>
        <p>
          You are a member of {name}.{suspended ? " It is suspended by the platform operator, so the market can only be read." : trading ? null : " Trading in this market has ended."}
        </p>
        <OpenMarket marketId={market.id} />
        {trading && !suspended && user.roles.includes("trader") ? <CreditsHint organization={name} /> : null}
      </>
    );
  }
  // Until the memberships are read, a member in another session would be offered to join.
  if (loading) return <StatusMessage>Looking up your organizations...</StatusMessage>;
  if (membership) return <SwitchForLink organization={membership} />;
  if (!next.includes("join")) {
    // Without the list a member would be told the same, and there is something to do: members of a suspended
    // organization still read there. A join needs no such care, since it tells a member so.
    if (error !== null) {
      return (
        <>
          <ProblemDisplay error={error} heading="Your organizations could not be loaded" />
          <button type="button" className="button" onClick={reload}>
            Try again
          </button>
        </>
      );
    }
    return <p>{name} is suspended by the platform operator and takes no new members. Open the link again once it is reactivated.</p>;
  }
  if (hasAnyRole(user, ["platform-admin"])) return <p>{NO_JOIN}</p>;
  return <JoinByLink token={token} name={name} />;
}

function Refused({ refusal: { organization, next } }: { refusal: LinkRefusal }) {
  const { user } = useAuth();
  if (next.includes("sign_in")) {
    return (
      <>
        <h1>Sign in to open this link</h1>
        <p>The link is not for everyone. Once you are signed in, this page says whether it is meant for you.</p>
        <SignInForLink />
      </>
    );
  }
  if (next.includes("switch_organization")) {
    const name = organization ?? "another organization";
    return (
      <>
        <h1>This link is for members only</h1>
        <p role="alert">The market belongs to {name}, and you are not a member.</p>
        {user && hasAnyRole(user, ["platform-admin"]) ? (
          <p>{NO_JOIN}</p>
        ) : (
          <p>
            Ask one of its tenant admins for an invite code and <Link to="/join">join with it</Link>; the market is then in your list.
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <h1>This link is not for your account</h1>
      <p role="alert">
        It is for chosen people only, and {user?.email ?? "the e-mail address of your account"} is not on the list, or the address is not confirmed yet.
      </p>
      <p>Ask the person who sent it for a link to your address.</p>
    </>
  );
}
