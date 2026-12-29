import { ApiError } from "../api/errors";
import { describeWait } from "../lib/format";
import type { ChangeFailure } from "../lib/lost-tries";
import { ProblemDisplay } from "./ProblemDisplay";

interface ChangeProblemProps {
  /** As useLostTries judges it. */
  failure: ChangeFailure;
  /** The heading of a refusal, e.g. "The role was not changed". */
  refused: string;
  /** What may have been done all the same, e.g. "the role was changed". */
  done: string;
  /** What to do then; the change has to be one that is harmless to send twice. */
  again: string;
  showTitle?: boolean;
}

/** A failed change. When its answer got lost it may have been made, and "was not changed" would be a guess. */
export function ChangeProblem({ failure: { error, unknown }, refused, done, again, showTitle = true }: ChangeProblemProps) {
  if (unknown) {
    const wait = error instanceof ApiError ? error.retryAfterSeconds : null;
    return <ProblemDisplay error={error} heading={`It is not known yet whether ${done}`} advice={wait === null ? again : `${again} Wait ${describeWait(wait)} before that.`} />;
  }
  return <ProblemDisplay error={error} heading={refused} showTitle={showTitle} />;
}
