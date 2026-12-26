import { useEffect, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { ApiError } from "../../api/errors";
import { linkRefusalOf, lookupSharedMarket } from "../../api/markets";
import type { LinkRefusal, SharedMarket } from "../../api/markets";
import { useAuth } from "../../auth/AuthContext";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { useDocumentTitle } from "../../lib/use-document-title";
import { currentOrganization, useOrganizations } from "../../organizations/OrganizationsContext";
import { useShareToken } from "../../share/ShareLinkContext";
import { tradingEnded } from "../markets/wording";
import { CreditsHint, OpenMarket, SharedMarketDetails, SignInForLink } from "./parts";

type Answer =
  | { kind: "shown"; shared: SharedMarket }
  | { kind: "refused"; refusal: LinkRefusal }
  /** One answer for a link that never existed, expired or was revoked. */
  | { kind: "gone" }
  | { kind: "failed"; error: unknown };

function answerOf(error: unknown): Answer {
  if (error instanceof ApiError && error.status === 404) return { kind: "gone" };
  const refusal = linkRefusalOf(error);
  return refusal ? { kind: "refused", refusal } : { kind: "failed", error };
}

/**
 * The page a share link opens, with or without a session: what the link shows of its market, and the one thing the
 * visitor can do next (POST /v1/shared-markets/lookup).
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
    const show = (next: Answer) => {
      if (!controller.signal.aborted) setAnswer(next);
    };
    lookupSharedMarket(api, token, controller.signal).then(
      (shared) => show({ kind: "shown", shared }),
      (error: unknown) => show(answerOf(error)),
    );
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
      return <Shown shared={answer.shared} />;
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

function Shown({ shared }: { shared: SharedMarket }) {
  return (
    <>
      <h1>{shared.market.question}</h1>
      <SharedMarketDetails shared={shared} />
      <NextStep shared={shared} />
    </>
  );
}

function NextStep({ shared: { market, organization, next } }: { shared: SharedMarket }) {
  const { user } = useAuth();
  const { organizations } = useOrganizations();
  const name = organization.name ?? "the organization";
  const trading = market.status === "open" && !tradingEnded(market);

  if (next.includes("sign_in")) {
    return (
      <>
        <p>{trading ? "Sign in to trade in this market." : "Trading in this market has ended. Sign in to see how it went."}</p>
        <SignInForLink />
      </>
    );
  }
  if (user?.tenantId === organization.alias) {
    // An open market without "trade" is one of a suspended organization; for any other market the list has to tell.
    const suspended = (market.status === "open" && !next.includes("trade")) || currentOrganization(organizations, organization.alias)?.status === "suspended";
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
  if (next.includes("join")) return <p>The market is for members of {name}, and your session is not in it.</p>;
  return (
    <p>
      {name} is suspended by the platform operator and takes no new members. Open the link again once it is reactivated.
    </p>
  );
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
        <p role="alert">The market belongs to {name}, and your session is not in it.</p>
        <p>If you are a member, choose that organization in the menu. Otherwise ask one of its tenant admins for an invite code.</p>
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
