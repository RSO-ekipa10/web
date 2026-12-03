import { Link } from "react-router";
import { hasAnyRole } from "../auth/access";
import type { Denial } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { useDocumentTitle } from "../lib/use-document-title";

const WHY: Record<Denial, string> = {
  role: "This page is not open to your role.",
  "tenant-required": "This page is for members of a tenant.",
  "tenant-present": "You are in a tenant already.",
};

/**
 * In place of a page the user's role or tenant rules out, also at a typed-in address. The menu hides such pages as
 * well; the real check is the API's, on every request.
 */
export function NotAllowedPage({ reason }: { reason: Denial }) {
  useDocumentTitle("Not allowed");
  const { user } = useAuth();
  // A platform admin never joins a tenant, so the hint is for everyone else.
  const showJoin = reason === "tenant-required" && user !== null && !hasAnyRole(user, ["platform-admin"]);
  return (
    <section>
      <h1>Not allowed</h1>
      <p role="alert">{WHY[reason]}</p>
      {showJoin && (
        <p>
          Got an invite code? <Link to="/join">Use it to join your tenant</Link>.
        </p>
      )}
      <p>
        <Link to="/">Go to the start page</Link>
      </p>
    </section>
  );
}
