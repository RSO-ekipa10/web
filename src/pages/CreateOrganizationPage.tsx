import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../api/ApiContext";
import { ApiError, isOutcomeUnknown } from "../api/errors";
import { createTenant, listAllMyOrganizations, SLUG_PATTERN, TENANT_NAME_MAX } from "../api/tenants";
import type { MyOrganization } from "../api/tenants";
import { Field } from "../components/Field";
import { ProblemDisplay } from "../components/ProblemDisplay";
import { StatusMessage } from "../components/StatusMessage";
import type { JoinedState } from "../organizations/joined";
import { useOrganizations } from "../organizations/OrganizationsContext";

const NAME_ERROR = `Enter a name of 1 to ${TENANT_NAME_MAX} characters.`;
const SLUG_ERROR = "Use 3 to 40 lowercase letters, digits and dashes; it cannot start or end with a dash.";

/** A slug proposed from the name: lowercase ASCII letters and digits, the rest folded into single dashes. */
export function slugFrom(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

interface Failure {
  error: unknown;
  outcomeUnknown: boolean;
  /** The user's organization that had the slug before. */
  taken?: MyOrganization;
}

/** Refusals a repeat gets because the first try went through after all. */
const REPEATED: ReadonlySet<string | null> = new Set(["slug_taken", "tenant_limit_reached"]);

/** What the user can do about a refusal; the service's own words, and the wait of a Retry-After, say what happened. */
function adviceFor({ error, outcomeUnknown, taken }: Failure): string | null {
  if (outcomeUnknown || !(error instanceof ApiError)) return null;
  if (taken && error.code === "slug_taken") return `Your organization ${taken.name} has this slug. Pick another slug, or switch to ${taken.name} on your profile.`;
  switch (error.code) {
    case "email_not_verified":
      return "Open the link in the verification e-mail, then sign out and sign in again.";
    case "tenant_limit_reached":
      return "Ask a tenant admin of one of your organizations for an invite instead, or ask the platform operator.";
    case "slug_taken":
      return "Pick another slug.";
    default:
      // The service's own 429 and 503 say why, and the problem display turns their Retry-After into the wait. Only the
      // gateway's limit on creations from one address answers a bare 429.
      return error.status === 429 && error.code === null ? "Too many organizations were created from your network lately. Try again later." : null;
  }
}

/**
 * Any signed-in user creates an organization and is its tenant admin at once (POST /v1/tenants). As after a join, the
 * profile page then waits until the identity provider has the membership and moves the session into it.
 *
 * The request has no Idempotency-Key, but a slug exists once: after a lost answer the memberships tell whether the
 * organization is there, and a repeat with the same slug never makes a second one.
 */
export function CreateOrganizationPage() {
  const api = useApi();
  const navigate = useNavigate();
  const { organizations, loading, error: listError, handOver } = useOrganizations();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The memberships from before the first try with a slug: what has it later and is not among them came from that try.
  const firstTry = useRef<{ slug: string; before: ReadonlySet<string> | null } | null>(null);

  const trimmedName = name.trim();
  const nameError = trimmedName.length === 0 || trimmedName.length > TENANT_NAME_MAX ? NAME_ERROR : null;
  const slugError = SLUG_PATTERN.test(slug) ? null : SLUG_ERROR;

  function changeName(value: string) {
    setName(value);
    if (!slugEdited) setSlug(slugFrom(value));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    setFailure(null);
    if (nameError || slugError) return;
    setBusy(true);
    if (firstTry.current?.slug !== slug) {
      firstTry.current = { slug, before: loading || listError ? null : new Set(organizations.map((organization) => organization.tenantId)) };
    }
    const { before } = firstTry.current;
    const goOn = (joined: JoinedState) => {
      handOver();
      void navigate("/profile", { state: { joined } });
    };
    try {
      const { tenant, membership } = await createTenant(api, { name: trimmedName, slug });
      goOn({ role: membership.role, tenantId: tenant.id, created: tenant.name, already: false });
    } catch (error) {
      const outcomeUnknown = isOutcomeUnknown(error);
      const own = outcomeUnknown || (error instanceof ApiError && REPEATED.has(error.code)) ? await ownWith(slug) : undefined;
      if (own && !before?.has(own.tenantId)) {
        // Without the memberships from before nobody can tell a new organization from an old one, so nothing is claimed.
        goOn({ role: own.role, tenantId: own.tenantId, ...(before ? { created: own.name, already: false } : {}) });
        return;
      }
      setFailure({ error, outcomeUnknown, ...(own ? { taken: own } : {}) });
      setBusy(false);
    }
  }

  /** The user's organization with that slug as tenants has it; undefined as well when the list cannot be read. */
  async function ownWith(wanted: string): Promise<MyOrganization | undefined> {
    const list = await listAllMyOrganizations(api).catch(() => null);
    return list?.organizations.find((organization) => organization.slug === wanted);
  }

  const advice = failure && adviceFor(failure);
  return (
    <section className="content-narrow">
      <h1>New organization</h1>
      <p>Create an organization for your team. You become its tenant admin and can invite the others.</p>
      <form noValidate aria-busy={busy} onSubmit={(event) => void submit(event)}>
        <Field id="organization-name" label="Name" error={checked ? nameError : null}>
          {(control) => <input {...control} type="text" required maxLength={TENANT_NAME_MAX} value={name} onChange={(event) => changeName(event.target.value)} />}
        </Field>
        <Field id="organization-slug" label="Slug" hint="Part of addresses: lowercase letters, digits and dashes, 3 to 40 characters." error={checked ? slugError : null}>
          {(control) => (
            <input
              {...control}
              type="text"
              required
              maxLength={40}
              autoCapitalize="off"
              spellCheck={false}
              value={slug}
              onChange={(event) => {
                setSlugEdited(true);
                setSlug(event.target.value);
              }}
            />
          )}
        </Field>
        <button type="submit" className="button" disabled={busy}>
          Create organization
        </button>
      </form>
      {busy ? <StatusMessage>Creating the organization...</StatusMessage> : null}
      {failure?.outcomeUnknown ? (
        <ProblemDisplay
          error={failure.error}
          heading="It is not known yet whether the organization was created"
          advice="Your organizations do not show it so far. Press the button again with the same slug: a slug can be used once, so this never makes a second one."
        />
      ) : failure ? (
        <ProblemDisplay error={failure.error} heading="The organization was not created" />
      ) : null}
      {advice ? <p>{advice}</p> : null}
    </section>
  );
}
