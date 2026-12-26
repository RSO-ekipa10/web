import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { evaluateAccess } from "../auth/access";
import { useAuth } from "../auth/AuthContext";
import { refusedSwitchMessage, refusedSwitchOf } from "../auth/organization-switch";
import { ROLE_LABELS } from "../auth/roles";
import type { AuthUser } from "../auth/types";
import { initialsOf } from "../lib/format";
import { OrganizationsProvider } from "../organizations/OrganizationsContext";
import { NAV_SECTIONS } from "../routes/route-table";
import type { AppRoute, NavSection } from "../routes/route-table";
import { CONTENT_ANCHOR } from "../share/link";
import { BalanceBadge } from "./BalanceBadge";
import { BalanceProvider } from "./BalanceContext";
import { BrandMark, Icon } from "./Icon";
import type { IconName } from "./Icon";
import { OrganizationSwitcher } from "./OrganizationSwitcher";
import { SuspendedBanner } from "./SuspendedBanner";

export interface NavItem {
  path: string;
  label: string;
  section: NavSection;
  icon: IconName;
}

const SECTION_RANK = new Map<NavSection, number>(NAV_SECTIONS.map(({ id }, index) => [id, index]));

/** A user's menu: the routes with a menu entry whose access rule the user meets, section by section, in their order. */
export function navigationFor(user: AuthUser, routes: readonly AppRoute[]): NavItem[] {
  return routes
    .flatMap((route) => (route.nav && evaluateAccess(user, route.access).allowed ? [{ path: route.path, ...route.nav }] : []))
    .sort((a, b) => (SECTION_RANK.get(a.section) ?? 0) - (SECTION_RANK.get(b.section) ?? 0) || a.order - b.order)
    .map(({ path, label, section, icon }) => ({ path, label, section, icon }));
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
      <span className="avatar" aria-hidden="true">
        {initialsOf(user.name)}
      </span>
      <span className="account-who">
        <span className="account-name">{user.name}</span>
        <span className="account-role">{roleLine(user)}</span>
      </span>
      <button type="button" className="button button-quiet sign-out" title="Sign out" onClick={() => void logout()}>
        <Icon name="sign-out" />
        <span>Sign out</span>
      </button>
    </div>
  );
}

function Menu({ items, open, onPick }: { items: NavItem[]; open: boolean; onPick: () => void }) {
  const sections = NAV_SECTIONS.flatMap(({ id, label }) => {
    const entries = items.filter((item) => item.section === id);
    return entries.length > 0 ? [{ id, label, entries }] : [];
  });
  return (
    <nav id="main-nav" aria-label="Main" className={open ? "nav nav-open" : "nav"}>
      {sections.map(({ id, label, entries }) => (
        <div key={id} className="nav-group">
          <p className="nav-heading" id={`nav-${id}`}>
            {label}
          </p>
          <ul aria-labelledby={`nav-${id}`}>
            {entries.map(({ path, label: text, icon }) => (
              <li key={path}>
                <NavLink to={path} onClick={onPick}>
                  <Icon name={icon} />
                  <span>{text}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The signed-in frame: skip link, the header with the organization, the balance, the menu of the user's roles and the
 * account, then the page, below the line about a refused switch (on the page it came back to) and the banner of a
 * suspended organization. Wide screens show the header as a sidebar; narrow ones fold everything but the balance
 * behind the menu button.
 */
export function Layout({ user, routes }: { user: AuthUser; routes: readonly AppRoute[] }) {
  const location = useLocation();
  const { pathname, key: locationKey } = location;
  const refused = refusedSwitchOf(location.state as unknown);
  // The menu is open for the page it was opened on: any navigation closes it, also the logo, the balance or a link in
  // the page, since the sticky bar with an open menu would cover the new page.
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const menuOpen = menuOpenOn === locationKey;
  const main = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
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
        <a className="skip-link" href={CONTENT_ANCHOR}>
          Skip to the content
        </a>
        <div className="shell">
          <header
            className={menuOpen ? "topbar menu-open" : "topbar"}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !menuOpen) return;
              setMenuOpenOn(null);
              toggle.current?.focus();
            }}
          >
            <div className="topbar-bar">
              <Link className="brand" to="/">
                <BrandMark />
                <span>Chance</span>
              </Link>
              {holdsCredits(user) ? <BalanceBadge /> : null}
              <button type="button" className="nav-toggle" ref={toggle} aria-controls="main-nav" aria-expanded={menuOpen} onClick={() => setMenuOpenOn(menuOpen ? null : locationKey)}>
                <Icon name={menuOpen ? "close" : "menu"} />
                <span>Menu</span>
              </button>
            </div>
            <div className="topbar-panel">
              <OrganizationSwitcher />
              <Menu items={navigationFor(user, routes)} open={menuOpen} onPick={() => setMenuOpenOn(null)} />
              <Account user={user} />
            </div>
          </header>
          <main id="main" ref={main} tabIndex={-1} className="content">
            {refused ? (
              <p className="notice-box" role="status">
                {refusedSwitchMessage(refused.name)}
              </p>
            ) : null}
            {user.tenantId ? <SuspendedBanner key={user.tenantId} tenantId={user.tenantId} /> : null}
            <Outlet />
          </main>
        </div>
      </BalanceProvider>
    </OrganizationsProvider>
  );
}
