import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../../api/ApiContext";
import { ApiError, isOutcomeUnknown } from "../../api/errors";
import { CLOSE_LEAD_MINUTES, CLOSE_MAX_DAYS, createMarket, DESCRIPTION_MAX, FUNDING_MAX, FUNDING_MIN, LINK_TYPE_LABELS, LINK_TYPES, QUESTION_MAX, QUESTION_MIN } from "../../api/markets";
import type { CreateMarketRequest, LinkType, SharingPolicy, WhoMayShare } from "../../api/markets";
import { Field } from "../../components/Field";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { formatCredits } from "../../lib/format";
import { localFieldMoment, localFieldValue } from "../../lib/local-time";
import { parseWholeNumber } from "../../lib/numbers";
import { formatStartingPrice, noStartingPrice, parseStartingPrice } from "../../lib/units";

type TextField = "question" | "description" | "closeTime" | "startingPrice" | "fundingAmount";
type FieldName = TextField | keyof SharingPolicy;
type FieldErrors = Partial<Record<FieldName, string>>;
const FIELDS: readonly FieldName[] = ["question", "description", "closeTime", "startingPrice", "fundingAmount", "whoMayShare", "linkTypes"];

const WHO_MAY_SHARE: readonly [WhoMayShare, string][] = [
  ["members", "Every member"],
  ["admins", "Tenant admins only"],
  ["none", "Nobody"],
];

const MINUTE = 60_000;

/** A week ahead at the full hour: a close time the form proposes. */
function proposedCloseTime(now: Date): string {
  const date = new Date(now.getTime() + 7 * 24 * 60 * MINUTE);
  date.setMinutes(0, 0, 0);
  return localFieldValue(date);
}

interface Values extends Record<TextField, string> {
  sharing: SharingPolicy;
}

/** The request when every field holds, else the words for each field that does not. */
function check(values: Values, now: number): { request: CreateMarketRequest | null; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const question = values.question.trim();
  const questionLength = Array.from(question).length;
  if (questionLength < QUESTION_MIN || questionLength > QUESTION_MAX) errors.question = `Ask in ${QUESTION_MIN} to ${QUESTION_MAX} characters.`;
  const description = values.description.trim();
  if (Array.from(description).length > DESCRIPTION_MAX) errors.description = `Keep it to ${DESCRIPTION_MAX.toLocaleString("en-US")} characters.`;
  // markets wants the instant; the field holds the browser's local time.
  const closeTime = localFieldMoment(values.closeTime)?.toISOString() ?? null;
  const closesAt = closeTime === null ? Number.NaN : Date.parse(closeTime);
  if (closeTime === null) errors.closeTime = "Pick a date and a time.";
  else if (closesAt <= now + CLOSE_LEAD_MINUTES * MINUTE) errors.closeTime = `Pick a time at least ${CLOSE_LEAD_MINUTES} minutes from now.`;
  else if (closesAt > now + CLOSE_MAX_DAYS * 24 * 60 * MINUTE) errors.closeTime = `Pick a time within ${CLOSE_MAX_DAYS} days.`;
  const startingPrice = parseStartingPrice(values.startingPrice);
  if (startingPrice === null) errors.startingPrice = "Enter a price from 0.01 to 0.99, with at most two decimals.";
  const fundingAmount = parseWholeNumber(values.fundingAmount, FUNDING_MIN, FUNDING_MAX);
  if (fundingAmount === null) errors.fundingAmount = `Enter whole credits from ${FUNDING_MIN.toLocaleString("en-US")} to ${FUNDING_MAX.toLocaleString("en-US")}.`;
  const { whoMayShare } = values.sharing;
  const linkTypes = whoMayShare === "none" ? [] : LINK_TYPES.filter((type) => values.sharing.linkTypes.includes(type));
  if (whoMayShare !== "none" && linkTypes.length === 0) errors.linkTypes = "Pick at least one, or let nobody share it.";
  if (Object.keys(errors).length > 0 || closeTime === null || startingPrice === null || fundingAmount === null) return { request: null, errors };
  return { request: { question, ...(description ? { description } : {}), closeTime, startingPrice, fundingAmount, sharing: { whoMayShare, linkTypes } }, errors };
}

/** markets names a field "closeTime", "/closeTime" or "body.closeTime"; the last part is the form's field. */
function serverFieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError)) return {};
  const errors: FieldErrors = {};
  for (const { field, message } of error.fieldErrors) {
    const name = field.split(/[./]/).pop() as FieldName;
    if (FIELDS.includes(name)) errors[name] = message;
  }
  return errors;
}

function adviceFor(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "tenant_suspended") return "Your organization is suspended: its markets can be read but not changed until the platform operator reactivates it.";
  return null;
}

/**
 * A tenant admin makes a market in draft (POST /v1/markets) and lands on its page, where it is opened: opening takes the
 * funding from the admin's credits, so nothing is paid here. Cancel or Escape closes the form, unless it is sending.
 * markets takes no Idempotency-Key here, so a second try makes a second draft: after a lost answer the page shows the
 * drafts (onOutcomeUnknown) and the form says to look there first.
 */
export function CreateMarketForm({ onCancel, onOutcomeUnknown }: { onCancel: () => void; onOutcomeUnknown: () => void }) {
  const api = useApi();
  const navigate = useNavigate();
  const [values, setValues] = useState<Values>(() => ({
    question: "",
    description: "",
    closeTime: proposedCloseTime(new Date()),
    startingPrice: "0.50",
    fundingAmount: "1000",
    sharing: { whoMayShare: "members", linkTypes: ["members"] },
  }));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const questionInput = useRef<HTMLInputElement>(null);

  // The form takes the place of the button that opened it, which had the focus.
  useEffect(() => questionInput.current?.focus(), []);

  const set = (name: TextField) => (value: string) => setValues((previous) => ({ ...previous, [name]: value }));
  const setSharing = (change: Partial<SharingPolicy>) => setValues((previous) => ({ ...previous, sharing: { ...previous.sharing, ...change } }));
  const yesPrice = parseStartingPrice(values.startingPrice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const { request, errors: found } = check(values, Date.now());
    setErrors(found);
    if (!request) return;
    setBusy(true);
    try {
      const market = await createMarket(api, request);
      void navigate(`/markets/${market.id}`, { state: { created: true } });
    } catch (error) {
      const fromServer = serverFieldErrors(error);
      setErrors(fromServer);
      // Field errors show under their fields; the rest of the answer still says what happened.
      setFailure(error);
      if (isOutcomeUnknown(error)) onOutcomeUnknown();
      setBusy(false);
    }
  }

  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    onCancel();
  };

  const advice = adviceFor(failure);
  const unknown = failure !== null && isOutcomeUnknown(failure);
  return (
    <form className="card create-market" noValidate aria-labelledby="create-market-heading" aria-busy={busy} onSubmit={(event) => void submit(event)} onKeyDown={escape}>
      <h2 id="create-market-heading">New market</h2>
      <Field id="market-question" label="Question" hint="A yes-or-no question about something nobody in the organization can decide." error={errors.question}>
        {(control) => <input {...control} ref={questionInput} type="text" maxLength={QUESTION_MAX} value={values.question} onChange={(event) => set("question")(event.target.value)} />}
      </Field>
      <Field id="market-description" label="Description (optional)" hint="How the question will be decided, and from which source." error={errors.description}>
        {(control) => <textarea {...control} rows={3} maxLength={DESCRIPTION_MAX} value={values.description} onChange={(event) => set("description")(event.target.value)} />}
      </Field>
      <Field id="market-close-time" label="Trading closes" hint="In your own time zone." error={errors.closeTime}>
        {(control) => <input {...control} type="datetime-local" value={values.closeTime} onChange={(event) => set("closeTime")(event.target.value)} />}
      </Field>
      <Field
        id="market-starting-price"
        label="Starting price of YES"
        hint={yesPrice === null ? "From 0.01 to 0.99 credits per share." : `NO starts at ${formatStartingPrice(noStartingPrice(yesPrice))}.`}
        error={errors.startingPrice}
      >
        {(control) => <input {...control} type="text" inputMode="decimal" value={values.startingPrice} onChange={(event) => set("startingPrice")(event.target.value)} />}
      </Field>
      <Field
        id="market-funding"
        label="Funding in credits"
        hint={`Taken from your balance when you open the market (${formatCredits(FUNDING_MIN)} to ${formatCredits(FUNDING_MAX)}); what the traders do not win comes back to you.`}
        error={errors.fundingAmount}
      >
        {(control) => <input {...control} type="text" inputMode="numeric" value={values.fundingAmount} onChange={(event) => set("fundingAmount")(event.target.value)} />}
      </Field>
      <SharingFields sharing={values.sharing} errors={errors} onChange={setSharing} />
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>
          Make the draft
        </button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {busy ? <StatusMessage>Making the market...</StatusMessage> : null}
      {failure ? (
        <ProblemDisplay
          error={failure}
          heading={unknown ? "It is not known yet whether the market was made" : "The market was not made"}
          advice={unknown ? "Look for it among the drafts below before you make it again: a second try would make a second draft." : undefined}
        />
      ) : null}
      {advice ? <p>{advice}</p> : null}
    </form>
  );
}

interface SharingFieldsProps {
  sharing: SharingPolicy;
  errors: FieldErrors;
  onChange: (change: Partial<SharingPolicy>) => void;
}

/** Who may make share links of the market, and for whom; the service never changes it later. */
function SharingFields({ sharing, errors, onChange }: SharingFieldsProps) {
  const toggle = (type: LinkType, on: boolean) => onChange({ linkTypes: on ? [...sharing.linkTypes, type] : sharing.linkTypes.filter((kept) => kept !== type) });
  return (
    <div className="field-group">
      <Field id="market-who-may-share" label="Who may share it by link" hint="This cannot be changed later." error={errors.whoMayShare}>
        {(control) => (
          <select {...control} value={sharing.whoMayShare} onChange={(event) => onChange({ whoMayShare: event.target.value as WhoMayShare })}>
            {WHO_MAY_SHARE.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {sharing.whoMayShare === "none" ? null : (
        <fieldset className="choices" aria-describedby={errors.linkTypes ? "market-link-types-error" : undefined}>
          <legend>A link may be for</legend>
          {LINK_TYPES.map((type) => (
            <label key={type}>
              <input type="checkbox" checked={sharing.linkTypes.includes(type)} onChange={(event) => toggle(type, event.target.checked)} /> {LINK_TYPE_LABELS[type]}
            </label>
          ))}
          {errors.linkTypes ? (
            <p id="market-link-types-error" className="field-error" role="alert">
              {errors.linkTypes}
            </p>
          ) : null}
        </fieldset>
      )}
    </div>
  );
}
