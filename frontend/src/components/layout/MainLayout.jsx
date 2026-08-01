import { useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as Icons from 'lucide-react';
import { ChevronDown, ChevronRight, LogOut, Menu, ShieldCheck, User as UserIcon, VenetianMask } from 'lucide-react';

import { useAuth } from '../../hooks/useAuth.jsx';
import apiClient from '../../api/client.js';
import useOrgTheme from '../../hooks/useOrgTheme.js';
import { NAV_GROUPS, buildRouteTitleMap } from '../../config/navigation.js';
import LanguageSwitcher from '../common/LanguageSwitcher.jsx';
import ThemeToggle from '../common/ThemeToggle.jsx';

function NavIcon({ name, size = 18 }) {
  const Cmp = Icons[name];
  return Cmp ? <Cmp size={size} aria-hidden="true" /> : <span style={{ width: size }} />;
}

/** A nav item is visible if it has no permission requirement, or the user holds it. */
function useVisibleNav() {
  const { hasPermission } = useAuth();
  return useMemo(() => {
    function filterGroup(group) {
      if (group.children) {
        const children = group.children.filter(
          (c) => !c.permission || hasPermission(c.permission, null),
        );
        return children.length ? { ...group, children } : null;
      }
      return !group.permission || hasPermission(group.permission, null) ? group : null;
    }
    return NAV_GROUPS.map(filterGroup).filter(Boolean);
  }, [hasPermission]);
}

function Sidebar({ collapsed, mobileOpen, onNavigate, orgName, logoUrl }) {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const location = useLocation();
  const visibleGroups = useVisibleNav();
  const [expanded, setExpanded] = useState(() =>
    Object.fromEntries(
      visibleGroups
        .filter((g) => g.children?.some((c) => location.pathname.startsWith(c.path)))
        .map((g) => [g.id, true]),
    ),
  );

  const displayName = user?.fullName || user?.username || t('common.account');

  return (
    <aside
      className={`sis-sidebar d-flex flex-column ${mobileOpen ? 'sis-sidebar--open' : ''}`}
      style={{ width: collapsed ? 'var(--sis-sidebar-width-collapsed)' : 'var(--sis-sidebar-width)', height: '100vh' }}
    >
      <div className="d-flex align-items-center gap-2 px-3 py-3 border-bottom border-white border-opacity-25 flex-shrink-0">
        {logoUrl ? (
          <img src={logoUrl} alt={orgName ?? 'Logo'} style={{ width: 24, height: 24, objectFit: 'contain', flexShrink: 0 }} />
        ) : (
          <Icons.GraduationCap size={24} />
        )}
        {!collapsed && <span className="fw-bold fs-6 text-truncate">{orgName ?? 'SIS'}</span>}
      </div>

      <nav className="py-2 overflow-auto flex-grow-1">
        {visibleGroups.map((group) =>
          group.children ? (
            <div key={group.id}>
              <button
                type="button"
                className="btn w-100 text-white d-flex align-items-center justify-content-between px-3 py-2 text-start"
                onClick={() => setExpanded((e) => ({ ...e, [group.id]: !e[group.id] }))}
              >
                <span className="d-flex align-items-center gap-2">
                  <NavIcon name={group.icon} />
                  {!collapsed && <span className="small">{t(group.labelKey)}</span>}
                </span>
                {!collapsed && (expanded[group.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
              </button>
              {expanded[group.id] &&
                group.children.map((child) => (
                  <NavLink
                    key={child.id}
                    to={child.path}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      `d-flex align-items-center gap-2 px-3 py-2 text-decoration-none text-white-50 sis-nav-link ${
                        isActive ? 'sis-nav-link--active' : ''
                      }`
                    }
                    style={{ paddingInlineStart: collapsed ? undefined : '2.5rem' }}
                  >
                    <NavIcon name={child.icon} size={16} />
                    {!collapsed && <span className="small">{t(child.labelKey)}</span>}
                  </NavLink>
                ))}
            </div>
          ) : (
            <NavLink
              key={group.id}
              to={group.path}
              onClick={onNavigate}
              className={({ isActive }) =>
                `d-flex align-items-center gap-2 px-3 py-2 text-decoration-none text-white sis-nav-link ${
                  isActive ? 'sis-nav-link--active' : ''
                }`
              }
            >
              <NavIcon name={group.icon} />
              {!collapsed && <span className="small">{t(group.labelKey)}</span>}
            </NavLink>
          ),
        )}
      </nav>

      <div className="border-top border-white border-opacity-25 p-2 flex-shrink-0">
        <div className={`d-flex align-items-center gap-2 ${collapsed ? 'justify-content-center' : ''}`}>
          <div
            className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
            style={{ width: 32, height: 32, background: 'rgba(255, 255, 255, 0.15)' }}
          >
            <UserIcon size={16} />
          </div>
          {!collapsed && (
            <div className="flex-grow-1 text-truncate">
              <div className="small fw-semibold text-truncate" title={displayName}>{displayName}</div>
              {user?.fullName && user?.username && (
                <div className="text-white-50 text-truncate" style={{ fontSize: '0.7rem' }}>{user.username}</div>
              )}
            </div>
          )}
          <Link
            to="/account/security"
            className="btn btn-sm btn-link text-white-50 p-1 flex-shrink-0"
            aria-label={t('security.title')}
            title={t('security.title')}
          >
            <ShieldCheck size={16} />
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-link text-white-50 p-1 flex-shrink-0"
            onClick={logout}
            aria-label={t('common.signOut')}
            title={t('common.signOut')}
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}

function Topbar({ onToggleSidebar, onToggleMobile, breadcrumb }) {
  const { t } = useTranslation();

  return (
    <header
      className="d-flex align-items-center justify-content-between px-3 border-bottom"
      style={{ height: 64, backgroundColor: 'var(--sis-navbar-bg)' }}
    >
      <div className="d-flex align-items-center gap-3">
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary d-none d-lg-inline-flex"
          onClick={onToggleSidebar}
          aria-label={t('common.toggleSidebar')}
        >
          <Menu size={16} />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary d-lg-none"
          onClick={onToggleMobile}
          aria-label={t('common.toggleNavigation')}
        >
          <Menu size={16} />
        </button>
        <nav aria-label="breadcrumb" className="d-none d-md-block">
          <ol className="breadcrumb mb-0">
            {breadcrumb.map((crumb, i) => (
              <li
                key={`${crumb.labelKey}-${i}`}
                className={`breadcrumb-item ${i === breadcrumb.length - 1 ? 'active' : ''}`}
              >
                {crumb.path ? <Link to={crumb.path}>{t(crumb.labelKey)}</Link> : t(crumb.labelKey)}
              </li>
            ))}
          </ol>
        </nav>
      </div>

      <div className="d-flex align-items-center gap-2">
        <LanguageSwitcher />
        <ThemeToggle />
      </div>
    </header>
  );
}

/** Authenticated app shell: sidebar + topbar + routed content. */
/**
 * Persistent warning while a Super Admin is acting as another user. Deliberately
 * unmissable and not dismissible — the whole risk of impersonation is forgetting
 * you are in it. "Stop" discards the impersonation token and returns the admin
 * to their own session.
 */
function ImpersonationBanner() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  if (!user?.impersonatedBy) return null;

  async function stop() {
    try {
      await apiClient.post('/admin/impersonation/stop');
    } catch {
      // The audit write is best-effort; the session must end either way.
    }
    logout();
  }

  return (
    <div
      className="d-flex align-items-center justify-content-between gap-2 px-3 py-2 border-bottom"
      style={{ background: 'var(--bs-warning-bg-subtle)', borderColor: 'var(--bs-warning-border-subtle)' }}
      role="status"
    >
      <span className="small d-flex align-items-center gap-2">
        <VenetianMask size={16} />
        {t('impersonation.banner', { user: user.username, admin: user.impersonatedByUsername })}
      </span>
      <button type="button" className="btn btn-sm btn-warning" onClick={stop}>
        {t('impersonation.stop')}
      </button>
    </div>
  );
}

export default function MainLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const branding = useOrgTheme();

  const breadcrumb = useMemo(() => {
    const map = buildRouteTitleMap(NAV_GROUPS);
    return map[location.pathname] ?? [{ labelKey: 'nav.dashboard', path: '/dashboard' }];
  }, [location.pathname]);

  return (
    <div className="d-flex" style={{ minHeight: '100vh' }}>
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onNavigate={() => setMobileOpen(false)}
        orgName={branding?.name}
        logoUrl={branding?.logoUrl}
      />
      {mobileOpen && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-lg-none"
          style={{ zIndex: 1030, background: 'rgba(0,0,0,0.4)' }}
          onClick={() => setMobileOpen(false)}
        />
      )}
      <div className="flex-grow-1 d-flex flex-column" style={{ minWidth: 0 }}>
        <Topbar
          onToggleSidebar={() => setCollapsed((c) => !c)}
          onToggleMobile={() => setMobileOpen((o) => !o)}
          breadcrumb={breadcrumb}
        />
        <ImpersonationBanner />
        <main className="flex-grow-1 bg-body-tertiary overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
