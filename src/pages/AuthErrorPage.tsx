import { useAuth } from "../auth/AuthContext";
import { useSignIn } from "../auth/use-sign-in";
import { SignInStalled } from "../components/SignInStalled";
import { useDocumentTitle } from "../lib/use-document-title";
import { SHARE_PATH } from "../share/link";
import { useShareToken } from "../share/ShareLinkContext";

const FALLBACK = "The identity provider did not complete the login.";

/** The login did not finish: the identity provider refused it, or its answer was not valid. */
export function AuthErrorPage() {
  useDocumentTitle("Sign-in failed");
  const { error } = useAuth();
  const { signIn, failed } = useSignIn();
  // A sign-in that started from a share link goes back to it.
  const returnTo = useShareToken() === null ? "/" : SHARE_PATH;
  return (
    <section className="card">
      <h1>Sign-in failed</h1>
      <div role="alert" className="problem">
        <p className="problem-title">The sign-in did not go through.</p>
        <p>{error?.message || FALLBACK}</p>
      </div>
      {failed ? <SignInStalled /> : null}
      <button type="button" className="button" onClick={() => signIn(returnTo)}>
        Sign in again
      </button>
    </section>
  );
}
