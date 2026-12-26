import { ApiError } from "../../api/errors";
import type { Side } from "../../api/trading";

// What buying and selling have in common.

const SIDES: readonly Side[] = ["YES", "NO"];

export const isMarketNotOpen = (error: unknown): boolean => error instanceof ApiError && error.code === "market_not_open";

/** A member a refusal with `code` adds to its problem, such as the most the offers take; null when it does not say. */
export function amountOf(error: unknown, code: string, member: string): number | null {
  if (!(error instanceof ApiError) || error.code !== code) return null;
  const value = error.extensions[member];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

interface SideChoiceProps {
  /** Of the radio group, unlike any other on the page. */
  name: string;
  value: Side;
  disabled: boolean;
  onChange: (side: Side) => void;
}

export function SideChoice({ name, value, disabled, onChange }: SideChoiceProps) {
  return (
    <fieldset className="side-choice">
      <legend>Side</legend>
      {SIDES.map((side) => (
        <label key={side} className={`side side-${side.toLowerCase()}`}>
          <input type="radio" name={name} value={side} checked={value === side} disabled={disabled} onChange={() => onChange(side)} /> {side}
        </label>
      ))}
    </fieldset>
  );
}
