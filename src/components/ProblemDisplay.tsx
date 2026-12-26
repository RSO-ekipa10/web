import type { ReactNode } from "react";
import { ApiError } from "../api/errors";
import { describeWait } from "../lib/format";

interface ProblemDisplayProps {
  /** What went wrong: an ApiError shows its title and detail, anything else a general message. */
  error: unknown;
  /** Instead of the title, e.g. "The member could not be changed". */
  heading?: string;
  /** False leaves the title out under a heading when a detail says more; tenants' titles are reason phrases ("Gone"). */
  showTitle?: boolean;
  /** What to do, in place of the answer's own detail and wait: "try again" is wrong for a change that may have been made. */
  advice?: ReactNode;
}

/**
 * A failed request in words: the problem's title and detail, the fields at fault, how long to wait when the service
 * sent Retry-After, and the correlation id to quote when asking for help. Never a stack trace or raw JSON.
 */
export function ProblemDisplay({ error, heading, showTitle = true, advice }: ProblemDisplayProps) {
  if (!(error instanceof ApiError)) {
    return (
      <div className="problem" role="alert">
        <p className="problem-title">{heading ?? "Something went wrong"}</p>
        <p>{advice ?? "The page could not finish what you asked for. Try again in a moment."}</p>
      </div>
    );
  }
  const detail = advice ?? error.detail;
  return (
    <div className="problem" role="alert">
      <p className="problem-title">{heading ?? error.title}</p>
      {heading !== undefined && heading !== error.title && (showTitle || !detail) ? <p>{error.title}</p> : null}
      {detail ? <p>{detail}</p> : null}
      {error.fieldErrors.length > 0 ? (
        <ul className="problem-fields">
          {error.fieldErrors.map((item, index) => (
            <li key={`${item.field}-${index}`}>
              <strong>{item.field}</strong>: {item.message}
            </li>
          ))}
        </ul>
      ) : null}
      {error.retryAfterSeconds !== null && advice === undefined ? <p>Try again in {describeWait(error.retryAfterSeconds)}.</p> : null}
      {error.correlationId ? <p className="problem-reference">Reference: {error.correlationId}</p> : null}
    </div>
  );
}
