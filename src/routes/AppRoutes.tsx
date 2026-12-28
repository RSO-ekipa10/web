import { useMemo } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { landingPath } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { CALLBACK_PATH } from "../auth/oidc";
import { Layout } from "../components/Layout";
import { PageBoundary } from "../components/PageBoundary";
import { PublicFrame } from "../components/PublicFrame";
import { StatusMessage } from "../components/StatusMessage";
import { useConfig } from "../config/ConfigContext";
import { AuthErrorPage } from "../pages/AuthErrorPage";
import { MovedOnPage } from "../pages/MovedOnPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { SharePage } from "../pages/share/SharePage";
import { SignInPage } from "../pages/SignInPage";
import { SHARE_PATH } from "../share/link";
import { RouteView } from "./RouteView";
import { buildRoutes } from "./route-table";

function SigningIn() {
  return (
    <PublicFrame>
      <StatusMessage>Signing you in...</StatusMessage>
    </PublicFrame>
  );
}

/**
 * Without a session only the page of a share link and the sign-in page exist; with one, the route table inside the layout,
 * unless another tab has moved it to another organization.
 */
export function AppRoutes() {
  const { status, user, movedFrom } = useAuth();
  const { pathname } = useLocation();
  const config = useConfig();
  const routes = useMemo(() => buildRoutes(config), [config]);

  if (status === "loading") return <SigningIn />;
  if (status === "error") {
    return (
      <PublicFrame>
        <AuthErrorPage />
      </PublicFrame>
    );
  }
  if (movedFrom !== null) {
    return (
      <PublicFrame>
        <MovedOnPage from={movedFrom} />
      </PublicFrame>
    );
  }
  if (user === null) {
    return (
      <PublicFrame>
        {pathname === SHARE_PATH ? (
          <PageBoundary at={pathname}>
            <SharePage />
          </PageBoundary>
        ) : (
          <SignInPage />
        )}
      </PublicFrame>
    );
  }

  return (
    <Routes>
      {/* Only waits: AuthProvider moves on to the page asked for. A redirect here would win that race and lose a deep link. */}
      <Route path={CALLBACK_PATH} element={<SigningIn />} />
      <Route element={<Layout user={user} routes={routes} />}>
        <Route index element={<Navigate replace to={landingPath(user)} />} />
        {routes.map((route) => (
          <Route key={route.path} path={route.path} element={<RouteView route={route} />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
