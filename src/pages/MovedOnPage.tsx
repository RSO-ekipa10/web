import { useLocation } from "react-router";
import type { SwitchTarget } from "../auth/organization-switch";
import { useSignIn } from "../auth/use-sign-in";
import { SignInStalled } from "../components/SignInStalled";
import { useDocumentTitle } from "../lib/use-document-title";

/**
 * In place of every page once another tab signed in to another organization. Only the user moves the session back: a tab
 * that did it by itself would leave the other one behind, which would do the same in turn.
 */
export function MovedOnPage({ from }: { from: SwitchTarget }) {
  useDocumentTitle("Another tab has moved on");
  const { signIn, failed } = useSignIn();
  const { pathname, search } = useLocation();
  return (
    <section className="card">
      <h1>Another tab has moved on</h1>
      <div role="alert" className="notice-box">
        <p>
          This tab was in {from.name}, and another tab of this browser has gone on in another organization. A browser can be in one organization at a time.
        </p>
        <p>Come back here and this page opens again; the other tab then says the same as this one does now. What you sent from here before is kept.</p>
      </div>
      {failed ? <SignInStalled /> : null}
      <div className="actions">
        <button type="button" className="button" onClick={() => signIn(pathname + search, { organization: from })}>
          Go back to {from.name}
        </button>
        <button type="button" className="button button-quiet" onClick={() => signIn("/")}>
          Choose an organization
        </button>
      </div>
    </section>
  );
}
