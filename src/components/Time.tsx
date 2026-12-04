import { formatDateTime } from "../lib/format";

/** A timestamp in the reader's zone; the exact UTC value stays in dateTime and shows on hover. */
export function Time({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {formatDateTime(value)}
    </time>
  );
}
