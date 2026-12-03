import { evaluateAccess } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { useDocumentTitle } from "../lib/use-document-title";
import { NotAllowedPage } from "../pages/NotAllowedPage";
import type { AppRoute } from "./route-table";

// A component of its own: the title hook must not run when the page is refused.
function AllowedPage({ route }: { route: AppRoute }) {
  useDocumentTitle(route.title);
  return route.element;
}

/** The page of a route, or "not allowed" when the user's roles or tenant do not fit, typed-in addresses included. */
export function RouteView({ route }: { route: AppRoute }) {
  const { user } = useAuth();
  if (user === null) return null;
  const decision = evaluateAccess(user, route.access);
  return decision.allowed ? <AllowedPage route={route} /> : <NotAllowedPage reason={decision.reason} />;
}
