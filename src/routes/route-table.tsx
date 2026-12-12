import type { ReactElement } from "react";
import type { RouteAccess } from "../auth/access";
import type { AppConfig } from "../config/types";
import { InvitesPage } from "../pages/admin/InvitesPage";
import { MembersPage } from "../pages/admin/MembersPage";
import { CreateOrganizationPage } from "../pages/CreateOrganizationPage";
import { JoinPage } from "../pages/JoinPage";
import { MarketPage } from "../pages/markets/MarketPage";
import { MarketsPage } from "../pages/markets/MarketsPage";
import { PortfolioPage } from "../pages/markets/PortfolioPage";
import { OwnedElsewherePage } from "../pages/OwnedElsewherePage";
import { PlatformTenantsPage } from "../pages/platform/PlatformTenantsPage";
import { ProfilePage } from "../pages/ProfilePage";
import { DepositReturnPage } from "../pages/wallet/DepositReturnPage";
import { WalletPage } from "../pages/wallet/WalletPage";

export interface AppRoute {
  path: string;
  /** The tab title, "<title> - Chance". */
  title: string;
  /** The same rule hides the menu entry and guards the address. */
  access: RouteAccess;
  /** Only routes with a menu entry have it; entries are sorted by order. */
  nav?: { label: string; order: number };
  element: ReactElement;
}

const TRADING: RouteAccess = { roles: ["trader", "tenant-admin"], tenant: "required" };
const TENANT_ADMIN: RouteAccess = { roles: ["tenant-admin"], tenant: "required" };
const PLATFORM_ADMIN: RouteAccess = { roles: ["platform-admin"] };

const placeholder = (title: string, services: string) => <OwnedElsewherePage title={title} services={services} />;

/**
 * Every page and who may open it: the router, the menu and the guard all read this one list. The deposit return paths
 * come from the configuration because payments sends the buyer there (DEPOSIT_SUCCESS_URL, DEPOSIT_CANCEL_URL).
 */
export function buildRoutes(config: AppConfig): AppRoute[] {
  return [
    // Every signed-in user. An invite or a new organization adds a further one, so members may join or create again; a
    // platform admin, who runs the platform, does neither.
    { path: "/profile", title: "Profile", access: {}, nav: { label: "Profile", order: 10 }, element: <ProfilePage /> },
    {
      path: "/join",
      title: "Join an organization",
      access: { notRoles: ["platform-admin"] },
      nav: { label: "Join an organization", order: 20 },
      element: <JoinPage />,
    },
    {
      path: "/organizations/new",
      title: "New organization",
      access: { notRoles: ["platform-admin"] },
      nav: { label: "New organization", order: 25 },
      element: <CreateOrganizationPage />,
    },

    // Trading, inside a tenant.
    { path: "/markets", title: "Markets", access: TRADING, nav: { label: "Markets", order: 30 }, element: <MarketsPage /> },
    { path: "/markets/:marketId", title: "Market", access: TRADING, element: <MarketPage /> },
    { path: "/portfolio", title: "Portfolio", access: TRADING, nav: { label: "Portfolio", order: 40 }, element: <PortfolioPage /> },
    { path: "/market-data", title: "Market data", access: TRADING, nav: { label: "Market data", order: 50 }, element: placeholder("Market data", "market-data") },

    // The wallet and the two pages the payment provider sends the buyer back to.
    { path: "/wallet", title: "Wallet", access: TRADING, nav: { label: "Wallet", order: 60 }, element: <WalletPage /> },
    { path: config.depositSuccessPath, title: "Deposit", access: TRADING, element: <DepositReturnPage variant="success" /> },
    { path: config.depositCancelPath, title: "Deposit cancelled", access: TRADING, element: <DepositReturnPage variant="cancelled" /> },

    // Running a tenant.
    { path: "/admin/members", title: "Members", access: TENANT_ADMIN, nav: { label: "Members", order: 70 }, element: <MembersPage /> },
    { path: "/admin/invites", title: "Invites", access: TENANT_ADMIN, nav: { label: "Invites", order: 80 }, element: <InvitesPage /> },
    { path: "/audit", title: "Audit log", access: TENANT_ADMIN, nav: { label: "Audit log", order: 90 }, element: placeholder("Audit log", "audit") },

    // Running the platform.
    { path: "/platform/tenants", title: "Tenants", access: PLATFORM_ADMIN, nav: { label: "Tenants", order: 100 }, element: <PlatformTenantsPage /> },
  ];
}
