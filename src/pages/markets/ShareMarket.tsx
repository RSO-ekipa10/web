import { useCallback, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { useApi } from "../../api/ApiContext";
import { createShareLink, LINK_ADDRESSES_MAX, LINK_TYPE_LABELS, linkTypesFor, listShareLinks } from "../../api/markets";
import type { CreatedShareLink, LinkType, Market } from "../../api/markets";
import { Field } from "../../components/Field";
import { OneTimeCode } from "../../components/OneTimeCode";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { readAddresses } from "../../lib/emails";
import type { AddressList } from "../../lib/emails";
import { usePagedList } from "../../lib/use-paged-list";
import { currentOrganization, useCurrentSuspended, useOrganizations } from "../../organizations/OrganizationsContext";
import { ShareLinkList } from "./ShareLinkList";

const TYPE_HINTS: Record<LinkType, string> = {
  members: "It opens the market for members only; nobody can join with it.",
  profiles: "Only an account with a confirmed e-mail address from your list can use it. Somebody who is not a member yet can join as a trader.",
  everyone: "Whoever gets the link sees the question and can join the organization as a trader.",
};

const DAY_MS = 24 * 60 * 60 * 1000;
const NEVER = "never";
const LIFETIMES = [
  ["1", "1 day"],
  ["7", "7 days"],
  ["30", "30 days"],
  [NEVER, "Until it is revoked"],
] as const;
const DEFAULT_LIFETIME = "7";

function addressError({ addresses, wrong }: AddressList): string | null {
  if (wrong.length > 0) return `Not an e-mail address: ${wrong.join(", ")}`;
  if (addresses.length === 0) return "Enter at least one e-mail address.";
  if (addresses.length > LINK_ADDRESSES_MAX) return `One link takes at most ${LINK_ADDRESSES_MAX} addresses; these are ${addresses.length}.`;
  return null;
}

interface ShareMarketProps {
  market: Market;
  /** The signed-in member's subject, to mark their own links. */
  userId: string;
  isAdmin: boolean;
}

/**
 * Share links of a market, for whomever its sharing policy names. Closed until asked for: most visits come to trade, and
 * the list of links costs a request.
 */
export function ShareMarket({ market, userId, isAdmin }: ShareMarketProps) {
  const [open, setOpen] = useState(false);
  const types = linkTypesFor(market, isAdmin);
  if (types.length === 0) return null;
  return (
    <section className="card" aria-labelledby="share-heading">
      <h2 id="share-heading">Share this market</h2>
      <div className="actions">
        <button type="button" className="button button-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide the links" : "Make or see links"}
        </button>
      </div>
      {open ? <ShareLinks market={market} types={types} userId={userId} isAdmin={isAdmin} /> : null}
    </section>
  );
}

function ShareLinks({ market, types, userId, isAdmin }: ShareMarketProps & { types: LinkType[] }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listShareLinks(api, market.id, cursor, signal), [api, market.id]);
  const list = usePagedList(fetchPage);
  const [made, setMade] = useState<CreatedShareLink | null>(null);
  const makeButton = useRef<HTMLButtonElement>(null);

  return (
    <>
      <NewLink market={market} types={types} button={makeButton} onSending={() => setMade(null)} onMade={setMade} onAnswer={list.reload} />
      {made ? (
        <MadeLink
          key={made.id}
          link={made}
          question={market.question}
          onDismiss={() => {
            // The box with the focus goes away; the next link starts where this one did.
            makeButton.current?.focus();
            setMade(null);
          }}
        />
      ) : null}
      <h3>{isAdmin ? "Links of this market" : "Your links"}</h3>
      <ShareLinkList marketId={market.id} userId={userId} list={list} />
    </>
  );
}

interface NewLinkProps {
  market: Market;
  types: LinkType[];
  button: RefObject<HTMLButtonElement | null>;
  onSending: () => void;
  onMade: (link: CreatedShareLink) => void;
  /** After every answer: a request that failed on its way back may have made a link too, and the list shows it. */
  onAnswer: () => void;
}

function NewLink({ market, types, button, onSending, onMade, onAnswer }: NewLinkProps) {
  const api = useApi();
  const suspended = useCurrentSuspended();
  const { organizations } = useOrganizations();
  const [type, setType] = useState(types[0] ?? "members");
  const [typed, setTyped] = useState("");
  const [lifetime, setLifetime] = useState<string>(DEFAULT_LIFETIME);
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const list = readAddresses(typed);
  const wrong = type === "profiles" ? addressError(list) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    setFailure(null);
    if (wrong !== null) return;
    onSending();
    setSending(true);
    try {
      const link = await createShareLink(api, market.id, {
        type,
        ...(type === "profiles" ? { emails: list.addresses } : {}),
        ...(lifetime === NEVER ? {} : { expiresAt: new Date(Date.now() + Number(lifetime) * DAY_MS).toISOString() }),
      });
      setTyped("");
      setChecked(false);
      onMade(link);
    } catch (error) {
      setFailure(error);
    } finally {
      setSending(false);
      onAnswer();
    }
  }

  const organization = currentOrganization(organizations, market.tenantId)?.name ?? "the organization";
  return (
    <form noValidate aria-busy={sending} onSubmit={(event) => void submit(event)}>
      {market.status === "open" ? null : <p className="hint">Trading has ended, so a link only shows the market.</p>}
      {types.length > 1 ? (
        <Field id="share-type" label="Who can use the link" hint={TYPE_HINTS[type]}>
          {(control) => (
            <select {...control} value={type} onChange={(event) => setType(event.target.value as LinkType)}>
              {types.map((value) => (
                <option key={value} value={value}>
                  {LINK_TYPE_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <p>
          {LINK_TYPE_LABELS[type]} ({organization}). {TYPE_HINTS[type]}
        </p>
      )}
      {type === "profiles" ? (
        <Field
          id="share-addresses"
          label="E-mail addresses"
          hint={`Up to ${LINK_ADDRESSES_MAX}, separated by commas, spaces or lines. Nobody gets a mail: send the link yourself.`}
          error={checked ? wrong : null}
        >
          {(control) => <textarea {...control} rows={3} autoCapitalize="none" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />}
        </Field>
      ) : null}
      <Field id="share-lifetime" label="How long it works">
        {(control) => (
          <select {...control} value={lifetime} onChange={(event) => setLifetime(event.target.value)}>
            {LIFETIMES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <button type="submit" ref={button} className="button" disabled={sending || suspended}>
        Make a link
      </button>
      {suspended ? <p className="hint">No new links while the organization is suspended; the ones below can still be revoked.</p> : null}
      {sending ? <StatusMessage>Making the link...</StatusMessage> : null}
      {failure ? <ProblemDisplay error={failure} heading="No link to show" /> : null}
    </form>
  );
}

/** The new link, once: its token follows the "#", which a browser sends to no server. */
function MadeLink({ link, question, onDismiss }: { link: CreatedShareLink; question: string; onDismiss: () => void }) {
  const url = new URL(link.urlPath, location.origin).href;
  const [sheetFailed, setSheetFailed] = useState(false);

  async function send() {
    setSheetFailed(false);
    try {
      await navigator.share({ title: question, url });
    } catch (error) {
      // Closing the sheet without a choice ends here too.
      setSheetFailed(!(error instanceof DOMException && error.name === "AbortError"));
    }
  }

  // Phones have a sheet of apps to send with; most desktop browsers do not.
  const sheet =
    typeof navigator.share === "function" ? (
      <button type="button" className="button" onClick={() => void send()}>
        Send the link...
      </button>
    ) : null;
  return (
    <OneTimeCode title="Share link" code={url} what="link" action={sheet} onDismiss={onDismiss}>
      <p>
        {LINK_TYPE_LABELS[link.type]};{" "}
        {link.expiresAt ? (
          <>
            works until <Time value={link.expiresAt} />.
          </>
        ) : (
          "works until it is revoked."
        )}
      </p>
      {sheetFailed ? <p role="status">The browser could not open its list of apps. Copy the link instead.</p> : null}
    </OneTimeCode>
  );
}
