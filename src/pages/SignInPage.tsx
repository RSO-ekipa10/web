import { useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { useSignIn } from "../auth/use-sign-in";
import { SignInStalled } from "../components/SignInStalled";
import { useDocumentTitle } from "../lib/use-document-title";

/**
 * Without a session: sign in, or create an account at the identity provider. Either way the browser comes back to the
 * address that was asked for.
 */
export function SignInPage() {
  useDocumentTitle("Sign in");
  const { notice } = useAuth();
  const { signIn, failed } = useSignIn();
  const { pathname, search } = useLocation();
  const returnTo = pathname + search;
  return (
    <section className="card sign-in">
      <h1>Sign in to Chance</h1>
      <p>Trade credits on how questions will turn out. Sign in for your tenant&apos;s markets, your wallet and your portfolio.</p>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {failed ? <SignInStalled /> : null}
      <div className="actions">
        <button type="button" className="button" onClick={() => signIn(returnTo)}>
          Sign in
        </button>
        <button type="button" className="button button-quiet" aria-describedby="sign-up-note" onClick={() => signIn(returnTo, { create: true })}>
          Create account
        </button>
      </div>
      <p id="sign-up-note" className="hint">
        A new account gets a mail with a link to confirm its e-mail address. After that it can create an organization or join one with an invite code.
      </p>
    </section>
  );
}
