import { AMOUNT_MAX, AMOUNT_MIN } from "../../api/payments";
import { Field } from "../../components/Field";
import { formatAmount } from "../../lib/format";
import { parseWholeNumber } from "../../lib/numbers";

export const parseAmount = (text: string): number | null => parseWholeNumber(text, AMOUNT_MIN, AMOUNT_MAX);

export const AMOUNT_RULE = `Enter a whole number of credits from ${AMOUNT_MIN} to ${AMOUNT_MAX.toLocaleString("en-US")}.`;

const RATE = "1 credit is 1 euro cent.";

interface AmountFieldProps {
  id: string;
  label: string;
  value: string;
  error: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}

/** Credits with their value in euros right under the field, so nobody pays a hundred times more than meant. */
export function AmountField({ id, label, value, error, disabled, onChange }: AmountFieldProps) {
  const amount = parseAmount(value);
  // The error, when there is one, already states the rule.
  const hint = amount !== null ? `${formatAmount(amount)}. ${RATE}` : error ? RATE : `${AMOUNT_RULE} ${RATE}`;
  return (
    <Field id={id} label={label} hint={hint} error={error}>
      {(control) => (
        <input {...control} type="text" inputMode="numeric" autoComplete="off" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  );
}
