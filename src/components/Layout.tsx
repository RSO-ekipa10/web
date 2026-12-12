import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { evaluateAccess } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { ROLE_LABELS } from "../auth/roles";
import type { AuthUser } from "../auth/types";
import { OrganizationsProvider } from "../organizations/OrganizationsContext";
import type { AppRoute } from "../routes/route-table";
import { BalanceBadge } from "./BalanceBadge";
import { BalanceProvider } from "./BalanceContext";
import { OrganizationSwitcher } from "./OrganizationSwitcher";
import { SuspendedBanner } from "./SuspendedBanner";

export interface NavItem {
  path: string;
  label: string;
}

/** A user's menu: the routes with a menu entry whose access rule the user meets, in their order. */
export function navigationFor(user: AuthUser, routes: readonly AppRoute[]): NavItem[] {
  return routes
    .flatMap((route) => (route.nav && evaluateAccess(user, route.access).allowed ? [{ path: route.path, ...route.nav }] : []))
    .sort((a, b) => a.order - b.order)
    .map(({ path, label }) => ({ path, label }));
}

function roleLine(user: AuthUser): string {
  if (user.roles.length === 0) return user.tenantId === null ? "No tenant yet" : "Member";
  return user.roles.map((role) => ROLE_LABELS[role]).join(", ");
}

/** Traders and tenant admins have credits in the organization of the session; a platform admin has none. */
const holdsCredits = (user: AuthUser): boolean => user.tenantId !== null && (user.roles.includes("trader") || user.roles.includes("tenant-admin"));

function Account({ user }: { user: AuthUser }) {
  const { logout } = useAuth();
  return (
    <div className="account">
      <OrganizationSwitcher />
      <span className="account-name">{user.name}</span>
      <span className="account-role">{roleLine(user)}</span>
      {holdsCredits(user) ? <BalanceBadge /> : null}
      <button type="button" className="button button-quiet" onClick={() => void logout()}>
        Sign out
      </button>
    </div>
  );
}

/** The signed-in frame: skip link, header with the menu of the user's roles and the account, then the page. */
export function Layout({ user, routes }: { user: AuthUser; routes: readonly AppRoute[] }) {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const focusedFor = useRef(pathname);

  // After a navigation keyboard and screen reader users start at the top of the new page, not in the menu.
  useEffect(() => {
    if (focusedFor.current === pathname) return;
    focusedFor.current = pathname;
    main.current?.focus();
  }, [pathname]);

  return (
    <OrganizationsProvider>
      <BalanceProvider>
        <a className="skip-link" href="#main">
          Skip to the content
        </a>
        <header className="topbar">
          <Link className="brand" to="/">
            Chance
          </Link>
          <button type="button" className="nav-toggle" aria-controls="main-nav" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            Menu
          </button>
          <nav id="main-nav" aria-label="Main" className={menuOpen ? "nav nav-open" : "nav"}>
            <ul>
              {navigationFor(user, routes).map(({ path, label }) => (
                <li key={path}>
                  <NavLink to={path} onClick={() => setMenuOpen(false)}>
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <Account user={user} />
        </header>
        <main id="main" ref={main} tabIndex={-1} className="content">
          {user.tenantId ? <SuspendedBanner key={user.tenantId} tenantId={user.tenantId} /> : null}
          <Outlet />
        </main>
      </BalanceProvider>
    </OrganizationsProvider>
  );
}
