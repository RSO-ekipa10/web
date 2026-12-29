import { isOutcomeUnknown } from "../api/errors";
import { ProblemDisplay } from "./ProblemDisplay";

interface ChangeProblemProps {
  error: unknown;
  /** The heading of a refusal, e.g. "The role was not changed". */
  refused: string;
  /** What may have been done all the same, e.g. "the role was changed". */
  done: string;
  /** What to do then; the change has to be one that is harmless to send twice. */
  again: string;
  showTitle?: boolean;
}

/** A failed change. When its answer got lost it may have been made, and "was not changed" would be a guess. */
export function ChangeProblem({ error, refused, done, again, showTitle = true }: ChangeProblemProps) {
  if (isOutcomeUnknown(error)) return <ProblemDisplay error={error} heading={`It is not known yet whether ${done}`} advice={again} />;
  return <ProblemDisplay error={error} heading={refused} showTitle={showTitle} />;
}
