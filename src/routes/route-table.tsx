import type { ReactElement } from "react";
import type { RouteAccess } from "../auth/access";
import type { IconName } from "../components/Icon";
import type { AppConfig } from "../config/types";
import { InvitesPage } from "../pages/admin/InvitesPage";
import { MembersPage } from "../pages/admin/MembersPage";
import { AuditPage } from "../pages/audit/AuditPage";
import { CreateOrganizationPage } from "../pages/CreateOrganizationPage";
import { JoinPage } from "../pages/JoinPage";
import { MarketPage } from "../pages/markets/MarketPage";
import { MarketsPage } from "../pages/markets/MarketsPage";
import { PortfolioPage } from "../pages/markets/PortfolioPage";
import { OwnedElsewherePage } from "../pages/OwnedElsewherePage";
import { PlatformTenantsPage } from "../pages/platform/PlatformTenantsPage";
import { ProfilePage } from "../pages/ProfilePage";
import { SharePage } from "../pages/share/SharePage";
import { ShareReadyPage } from "../pages/share/ShareReadyPage";
import { DepositReturnPage } from "../pages/wallet/DepositReturnPage";
import { WalletPage } from "../pages/wallet/WalletPage";
import { SHARE_PATH, SHARE_READY_PATH } from "../share/link";

/** The menu's groups, in the order they are shown. */
export const NAV_SECTIONS = [
  { id: "trading", label: "Trading" },
  { id: "organization", label: "Organization" },
  { id: "platform", label: "Platform" },
  { id: "account", label: "Account" },
] as const;

export type NavSection = (typeof NAV_SECTIONS)[number]["id"];

export interface AppRoute {
  path: string;
  /** The tab title, "<title> - Chance". */
  title: string;
  /** The same rule hides the menu entry and guards the address. */
  access: RouteAccess;
  /** Only routes with a menu entry have it; entries are grouped by section, then sorted by order. */
  nav?: { label: string; order: number; section: NavSection; icon: IconName };
  element: ReactElement;
}

const TRADING: RouteAccess = { roles: ["trader", "tenant-admin"], tenant: "required" };
const TENANT_ADMIN: RouteAccess = { roles: ["tenant-admin"], tenant: "required" };
const PLATFORM_ADMIN: RouteAccess = { roles: ["platform-admin"] };

const placeholder = (title: string, coming: string) => <OwnedElsewherePage title={title} coming={coming} />;

/**
 * Every page and who may open it: the router, the menu and the guard all read this one list. The gateway keeps
 * /admin closed (Keycloak's console) and gives /v1, /realms, /resources and /checkout to others: a page there would open
 * from the menu and not by its address. The deposit return paths come from the configuration because payments sends the
 * buyer there (DEPOSIT_SUCCESS_URL, DEPOSIT_CANCEL_URL).
 */
export function buildRoutes(config: AppConfig): AppRoute[] {
  return [
    // Every signed-in user. An invite or a new organization adds a further one, so members may join or create again; a
    // platform admin, who runs the platform, does neither.
    { path: "/profile", title: "Profile", access: {}, nav: { label: "Profile", order: 10, section: "account", icon: "profile" }, element: <ProfilePage /> },
    {
      path: "/join",
      title: "Join an organization",
      access: { notRoles: ["platform-admin"] },
      nav: { label: "Join an organization", order: 20, section: "account", icon: "join" },
      element: <JoinPage />,
    },
    {
      path: "/organizations/new",
      title: "New organization",
      access: { notRoles: ["platform-admin"] },
      nav: { label: "New organization", order: 25, section: "account", icon: "plus" },
      element: <CreateOrganizationPage />,
    },
    // Also without a session (AppRoutes); the link itself decides what each visitor sees.
    { path: SHARE_PATH, title: "Shared market", access: {}, element: <SharePage /> },
    { path: SHARE_READY_PATH, title: "Shared market", access: {}, element: <ShareReadyPage /> },

    // Trading, inside a tenant.
    {
      path: "/markets",
      title: "Markets",
      access: TRADING,
      nav: { label: "Markets", order: 30, section: "trading", icon: "markets" },
      element: <MarketsPage />,
    },
    { path: "/markets/:marketId", title: "Market", access: TRADING, element: <MarketPage /> },
    {
      path: "/portfolio",
      title: "Portfolio",
      access: TRADING,
      nav: { label: "Portfolio", order: 40, section: "trading", icon: "portfolio" },
      element: <PortfolioPage />,
    },
    {
      path: "/market-data",
      title: "Market data",
      access: TRADING,
      nav: { label: "Market data", order: 50, section: "trading", icon: "market-data" },
      element: placeholder("Market data", "Price history and charts of the markets"),
    },

    // The wallet and the two pages the payment provider sends the buyer back to.
    { path: "/wallet", title: "Wallet", access: TRADING, nav: { label: "Wallet", order: 60, section: "trading", icon: "wallet" }, element: <WalletPage /> },
    { path: config.depositSuccessPath, title: "Deposit", access: TRADING, element: <DepositReturnPage variant="success" /> },
    { path: config.depositCancelPath, title: "Deposit cancelled", access: TRADING, element: <DepositReturnPage variant="cancelled" /> },

    // Running a tenant.
    {
      path: "/organization/members",
      title: "Members",
      access: TENANT_ADMIN,
      nav: { label: "Members", order: 70, section: "organization", icon: "members" },
      element: <MembersPage />,
    },
    {
      path: "/organization/invites",
      title: "Invites",
      access: TENANT_ADMIN,
      nav: { label: "Invites", order: 80, section: "organization", icon: "invites" },
      element: <InvitesPage />,
    },
    {
      path: "/audit",
      title: "Audit log",
      access: TENANT_ADMIN,
      nav: { label: "Audit log", order: 90, section: "organization", icon: "audit" },
      element: <AuditPage />,
    },

    // Running the platform.
    {
      path: "/platform/tenants",
      title: "Tenants",
      access: PLATFORM_ADMIN,
      nav: { label: "Tenants", order: 100, section: "platform", icon: "tenants" },
      element: <PlatformTenantsPage />,
    },
  ];
}
