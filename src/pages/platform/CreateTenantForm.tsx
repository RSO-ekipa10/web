import { useState } from "react";
import type { FormEvent } from "react";
import { useApi } from "../../api/ApiContext";
import { createTenant, SLUG_PATTERN, TENANT_NAME_MAX } from "../../api/tenants";
import type { CreateTenantResponse } from "../../api/tenants";
import { Field } from "../../components/Field";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";

const NAME_ERROR = `Enter a name of 1 to ${TENANT_NAME_MAX} characters.`;
const SLUG_ERROR = "Use 3 to 40 lowercase letters, digits and dashes; it cannot start or end with a dash.";

/** A platform admin creates a tenant; the answer brings the invite code for its first admin. */
export function CreateTenantForm({ onCreated }: { onCreated: (created: CreateTenantResponse) => void }) {
  const api = useApi();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const trimmedName = name.trim();
  const nameError = trimmedName.length === 0 || trimmedName.length > TENANT_NAME_MAX ? NAME_ERROR : null;
  const slugError = SLUG_PATTERN.test(slug) ? null : SLUG_ERROR;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    setFailure(null);
    if (nameError || slugError) return;
    setSending(true);
    try {
      const created = await createTenant(api, { name: trimmedName, slug });
      setName("");
      setSlug("");
      setChecked(false);
      onCreated(created);
    } catch (error) {
      setFailure(error);
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="card" noValidate aria-labelledby="new-tenant" aria-busy={sending} onSubmit={(event) => void submit(event)}>
      <h2 id="new-tenant">New tenant</h2>
      <Field id="tenant-name" label="Name" error={checked ? nameError : null}>
        {(control) => <input {...control} type="text" required maxLength={TENANT_NAME_MAX} value={name} onChange={(event) => setName(event.target.value)} />}
      </Field>
      <Field id="tenant-slug" label="Slug" hint="Part of addresses: lowercase letters, digits and dashes, 3 to 40 characters." error={checked ? slugError : null}>
        {(control) => (
          <input {...control} type="text" required maxLength={40} autoCapitalize="off" spellCheck={false} value={slug} onChange={(event) => setSlug(event.target.value)} />
        )}
      </Field>
      <button type="submit" className="button" disabled={sending}>
        Create tenant
      </button>
      {sending ? <StatusMessage>Creating the tenant...</StatusMessage> : null}
      {failure ? <ProblemDisplay error={failure} heading="The tenant was not created" /> : null}
    </form>
  );
}
