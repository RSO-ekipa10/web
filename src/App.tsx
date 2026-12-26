import { ApiProvider } from "./api/ApiContext";
import { AuthProvider } from "./auth/AuthContext";
import type { OidcClient } from "./auth/oidc";
import { ConfigContext } from "./config/ConfigContext";
import type { AppConfig } from "./config/types";
import { AppRoutes } from "./routes/AppRoutes";
import { ShareLinkProvider } from "./share/ShareLinkContext";

interface AppProps {
  config: AppConfig;
  manager: OidcClient;
  /** The tests' fetch; the browser's otherwise. */
  fetchImpl?: typeof fetch;
}

/** Everything below the router, which the caller brings: BrowserRouter in the browser, MemoryRouter in the tests. */
export function App({ config, manager, fetchImpl }: AppProps) {
  return (
    <ConfigContext value={config}>
      <AuthProvider manager={manager}>
        <ShareLinkProvider>
          <ApiProvider {...(fetchImpl ? { fetchImpl } : {})}>
            <AppRoutes />
          </ApiProvider>
        </ShareLinkProvider>
      </AuthProvider>
    </ConfigContext>
  );
}
