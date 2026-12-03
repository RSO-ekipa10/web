import { useAuth } from "../auth/AuthContext";
import { useDocumentTitle } from "../lib/use-document-title";

const FALLBACK = "The identity provider did not complete the login.";

/** The login did not finish: the identity provider refused it, or its answer was not valid. */
export function AuthErrorPage() {
  useDocumentTitle("Sign-in failed");
  const { error, login } = useAuth();
  return (
    <section className="card">
      <h1>Sign-in failed</h1>
      <div role="alert" className="problem">
        <p className="problem-title">The sign-in did not go through.</p>
        <p>{error?.message || FALLBACK}</p>
      </div>
      <button type="button" className="button" onClick={() => void login()}>
        Sign in again
      </button>
    </section>
  );
}
