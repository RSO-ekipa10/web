/** The browser never left for the identity provider: it is down, or the connection is. */
export function SignInStalled() {
  return (
    <div role="alert" className="problem">
      <p className="problem-title">The sign-in could not start.</p>
      <p>The identity provider does not answer. Try again in a moment.</p>
    </div>
  );
}
