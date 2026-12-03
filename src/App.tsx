import { AuthProvider } from "./auth/AuthContext";
import type { OidcClient } from "./auth/oidc";
import { ConfigContext } from "./config/ConfigContext";
import type { AppConfig } from "./config/types";
import { AppRoutes } from "./routes/AppRoutes";

interface AppProps {
  config: AppConfig;
  manager: OidcClient;
}

/** Everything below the router, which the caller brings: BrowserRouter in the browser, MemoryRouter in the tests. */
export function App({ config, manager }: AppProps) {
  return (
    <ConfigContext value={config}>
      <AuthProvider manager={manager}>
        <AppRoutes />
      </AuthProvider>
    </ConfigContext>
  );
}
