import { useMemo } from "react";
import { Navigate, Route, Routes } from "react-router";
import { landingPath } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { CALLBACK_PATH } from "../auth/oidc";
import { Layout } from "../components/Layout";
import { PublicFrame } from "../components/PublicFrame";
import { StatusMessage } from "../components/StatusMessage";
import { useConfig } from "../config/ConfigContext";
import { AuthErrorPage } from "../pages/AuthErrorPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { SignInPage } from "../pages/SignInPage";
import { RouteView } from "./RouteView";
import { buildRoutes } from "./route-table";

function SigningIn() {
  return (
    <PublicFrame>
      <StatusMessage>Signing you in...</StatusMessage>
    </PublicFrame>
  );
}

/** Without a session only the sign-in page exists; with one, the route table inside the layout. */
export function AppRoutes() {
  const { status, user } = useAuth();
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
  if (user === null) {
    return (
      <PublicFrame>
        <SignInPage />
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
