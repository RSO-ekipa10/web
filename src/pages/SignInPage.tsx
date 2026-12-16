import { useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { useDocumentTitle } from "../lib/use-document-title";

/** Without a session. The login comes back to the address that was asked for. */
export function SignInPage() {
  useDocumentTitle("Sign in");
  const { login, notice } = useAuth();
  const { pathname, search } = useLocation();
  return (
    <section className="card sign-in">
      <h1>Sign in to Chance</h1>
      <p>Trade credits on how questions will turn out. Sign in for your tenant&apos;s markets, your wallet and your portfolio.</p>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      <button type="button" className="button button-block" onClick={() => void login(pathname + search)}>
        Sign in
      </button>
    </section>
  );
}
