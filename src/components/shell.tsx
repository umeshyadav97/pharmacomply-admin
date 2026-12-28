'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Eye,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings,
  ShieldCheck,
  Store,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { useToast } from '@/components/toast-provider';
import { Badge, Btn, ErrorBanner, LoadingState, UnauthorizedScreen } from '@/components/ui';
import { getVisibleNavigation } from '@/lib/auth/permissions';
import { getSessionRemainingMinutes } from '@/lib/auth/session';
import {
  findActiveGroupId,
  isRouteActive,
  NavIconName,
} from '@/lib/config/navigation';
import { PREVIEW_ROLE_IDS } from '@/lib/config/roles';
import { repositories } from '@/lib/repositories';
import { SystemRoleId } from '@/lib/types';
import { cn, getInitials } from '@/lib/utils';

const ICON_MAP: Record<NavIconName, React.ComponentType<{ size?: number; className?: string }>> = {
  dashboard: LayoutDashboard,
  pharmacies: Store,
  inventory: Package,
  users: Users,
  website: Globe,
  reports: BarChart3,
  audit: History,
  settings: Settings,
};

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const {
    ready,
    configError,
    connectionError,
    refreshWorkspace,
    session,
    user,
    roles,
    pharmacies,
    actualRole,
    effectiveRole,
    previewRoleId,
    isPreviewing,
    isRealSuperAdmin,
    permissions,
    activePharmacy,
    activePharmacyId,
    setActivePharmacyId,
    setPreviewRole,
    logout,
  } = useWorkspace();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([
    'pharmacy-operations',
    'team-access',
    'public-website',
  ]);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  const isLoginRoute = pathname === '/admin/login';

  // Redirect unauthenticated users away from protected admin routes.
  useEffect(() => {
    if (!ready || isLoginRoute) return;
    if (!session || !user) {
      router.replace('/admin/login');
    }
  }, [ready, isLoginRoute, session, user, router]);

  // Load persisted sidebar UI preferences via SettingsRepository (never localStorage directly).
  useEffect(() => {
    if (!ready || !user || isLoginRoute) return;
    let active = true;
    repositories.settings.getAccountPreferences(user.id).then((prefs) => {
      if (!active) return;
      setSidebarCollapsed(Boolean(prefs.sidebarCollapsed));
      setExpandedGroups(
        Array.isArray(prefs.sidebarExpandedGroups)
          ? prefs.sidebarExpandedGroups
          : ['pharmacy-operations'],
      );
      setPrefsLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [ready, user, isLoginRoute]);

  // Auto-expand the navigation group containing the active route.
  useEffect(() => {
    if (isLoginRoute) return;
    const activeGroup = findActiveGroupId(pathname);
    if (!activeGroup) return;
    setExpandedGroups((prev) => (prev.includes(activeGroup) ? prev : [...prev, activeGroup]));
  }, [pathname, isLoginRoute]);

  // Close profile dropdown on outside click.
  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Surface configuration/connection errors as deduplicated top-right toasts as well.
  useEffect(() => {
    if (isLoginRoute) return;
    if (configError) {
      toast.error('Configuration error', configError);
    } else if (connectionError) {
      toast.error('Supabase connection error', connectionError);
    }
  }, [configError, connectionError, isLoginRoute, toast]);

  const persistSidebarPrefs = async (nextCollapsed: boolean, nextGroups: string[]) => {
    if (!user) return;
    await repositories.settings.updateAccountPreferences(user.id, {
      sidebarCollapsed: nextCollapsed,
      sidebarExpandedGroups: nextGroups,
    });
  };

  const toggleGroup = (groupId: string) => {
    const next = expandedGroups.includes(groupId)
      ? expandedGroups.filter((id) => id !== groupId)
      : [...expandedGroups, groupId];
    setExpandedGroups(next);
    if (prefsLoaded) void persistSidebarPrefs(sidebarCollapsed, next);
  };

  const toggleCollapse = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    if (prefsLoaded) void persistSidebarPrefs(next, expandedGroups);
  };

  const visibleNav = useMemo(
    () => getVisibleNavigation(permissions, effectiveRole?.id),
    [permissions, effectiveRole?.id],
  );

  const previewRoles = useMemo(
    () =>
      PREVIEW_ROLE_IDS.map((id) => roles.find((r) => r.id === id)).filter(
        (r): r is NonNullable<typeof r> => Boolean(r),
      ),
    [roles],
  );

  if (isLoginRoute) {
    return <>{children}</>;
  }

  if (!ready || !session || !user) {
    if (ready && configError) {
      return (
        <div className="grid min-h-screen place-items-center bg-[#f6f9f7] p-6">
          <div className="w-full max-w-lg">
            <ErrorBanner message={configError} onRetry={() => void refreshWorkspace()} />
          </div>
        </div>
      );
    }
    return (
      <div className="grid min-h-screen place-items-center bg-[#f6f9f7] p-6">
        <LoadingState label="Loading workspace..." />
      </div>
    );
  }

  const remainingMinutes = getSessionRemainingMinutes(session);

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await logout();
    toast.info('Signed out', 'You have been signed out.');
    router.push('/admin/login');
  };

  const handlePreviewChange = (roleId: SystemRoleId) => {
    if (roleId === user.roleId) {
      setPreviewRole(null);
      toast.info('Preview ended', 'Returned to your real Super Admin view.');
      return;
    }
    const target = roles.find((r) => r.id === roleId);
    setPreviewRole(roleId);
    toast.info(
      `Previewing as ${target?.name ?? roleId}`,
      'Your real role and permissions remain unchanged.',
    );
  };

  const sidebarContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className="flex h-[70px] shrink-0 items-center gap-3 border-b border-[#eaf1ed] px-4">
        <Link
          href="/admin"
          onClick={() => setMobileOpen(false)}
          className="flex min-w-0 items-center gap-3"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-sm">
            <ShieldCheck size={20} />
          </div>
          {(!sidebarCollapsed || isMobile) && (
            <div className="min-w-0">
              <div className="truncate text-base font-bold tracking-tight text-[#123b33]">
                PharmaComply
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                Admin Portal
              </div>
            </div>
          )}
        </Link>
        {isMobile ? (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
            className="ml-auto rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleCollapse}
            className={cn(
              'hidden rounded-lg p-1.5 text-slate-400 transition hover:bg-[#eff5f2] hover:text-brand-700 lg:flex',
              sidebarCollapsed ? 'mx-auto' : 'ml-auto',
            )}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1.5 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {visibleNav.map((group) => {
          const GroupIcon = ICON_MAP[group.icon];
          if (!group.children || group.children.length === 0) {
            const active = group.href ? isRouteActive(pathname, group.href) : false;
            return (
              <Link
                key={group.id}
                href={group.href ?? '/admin'}
                title={sidebarCollapsed && !isMobile ? group.label : undefined}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  sidebarCollapsed && !isMobile && 'justify-center px-2',
                  active
                    ? 'bg-brand-50 font-semibold text-brand-700 ring-1 ring-inset ring-brand-100'
                    : 'text-slate-600 hover:bg-[#f2f7f5] hover:text-[#123b33]',
                )}
              >
                <GroupIcon size={18} className="shrink-0" />
                {(!sidebarCollapsed || isMobile) && <span className="truncate">{group.label}</span>}
              </Link>
            );
          }

          const hasActiveChild = group.children.some((child) => isRouteActive(pathname, child.href));
          const isOpen = expandedGroups.includes(group.id) || hasActiveChild;

          if (sidebarCollapsed && !isMobile) {
            return (
              <div key={group.id} className="space-y-1 border-t border-[#eef3f1] pt-2 first:border-0">
                {group.children.map((child) => {
                  const ChildIcon = ICON_MAP[child.icon];
                  const active = isRouteActive(pathname, child.href);
                  return (
                    <Link
                      key={child.id}
                      href={child.href}
                      title={`${group.label} · ${child.label}`}
                      className={cn(
                        'flex items-center justify-center rounded-xl p-2.5 transition-colors',
                        active
                          ? 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100'
                          : 'text-slate-500 hover:bg-[#f2f7f5] hover:text-[#123b33]',
                      )}
                    >
                      <ChildIcon size={18} />
                    </Link>
                  );
                })}
              </div>
            );
          }

          return (
            <div key={group.id} className="pt-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={isOpen}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition-colors',
                  hasActiveChild
                    ? 'text-[#123b33]'
                    : 'text-slate-600 hover:bg-[#f2f7f5] hover:text-[#123b33]',
                )}
              >
                <GroupIcon
                  size={17}
                  className={cn('shrink-0', hasActiveChild ? 'text-brand-600' : 'text-slate-400')}
                />
                <span className="flex-1 truncate text-left">{group.label}</span>
                {isOpen ? (
                  <ChevronDown size={15} className="text-slate-400" />
                ) : (
                  <ChevronRight size={15} className="text-slate-400" />
                )}
              </button>

              {isOpen && (
                <div className="mt-1 space-y-0.5 border-l border-[#e4ece8] pl-3 ml-5">
                  {group.children.map((child) => {
                    const ChildIcon = ICON_MAP[child.icon];
                    const active = isRouteActive(pathname, child.href);
                    return (
                      <Link
                        key={child.id}
                        href={child.href}
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
                          active
                            ? 'bg-brand-50 font-semibold text-brand-700'
                            : 'text-slate-600 hover:bg-[#f2f7f5] hover:text-[#123b33]',
                        )}
                      >
                        <ChildIcon size={15} className="shrink-0" />
                        <span className="truncate">{child.label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f6f9f7]">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 hidden border-r border-[#e4ece8] bg-white transition-[width] duration-200 lg:block',
          sidebarCollapsed ? 'w-[74px]' : 'w-[264px]',
        )}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-[#0d221d]/45 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-[276px] max-w-[85vw] border-r border-[#e4ece8] bg-white shadow-2xl">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      <div
        className={cn(
          'flex min-h-screen flex-col transition-[padding] duration-200',
          sidebarCollapsed ? 'lg:pl-[74px]' : 'lg:pl-[264px]',
        )}
      >
        {/* Role preview banner (only shown during active preview) */}
        {isPreviewing && (
          <div className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 bg-amber-500 px-4 py-2 text-xs font-semibold text-amber-950 shadow-sm md:px-8">
            <div className="flex items-center gap-2">
              <Eye size={15} className="shrink-0" />
              <span>
                Previewing as <strong>{effectiveRole?.name}</strong> — your real role remains{' '}
                <strong>{actualRole?.name}</strong> with full permissions intact.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPreviewRole(null);
                toast.info('Preview ended', 'Returned to Super Admin view.');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-xs font-bold text-amber-900 shadow-sm transition hover:bg-amber-50"
            >
              <RotateCcw size={13} />
              Return to Super Admin
            </button>
          </div>
        )}

        {/* Top Header */}
        <header
          className={cn(
            'sticky z-30 flex h-[70px] items-center justify-between gap-3 border-b border-[#e4ece8] bg-white/95 px-4 backdrop-blur md:px-8',
            isPreviewing ? 'top-[36px]' : 'top-0',
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileOpen(true)}
              className="rounded-xl border border-[#dce6e1] p-2 text-slate-600 hover:bg-[#f2f7f5] lg:hidden"
            >
              <Menu size={19} />
            </button>

            <div className="min-w-0">
              {isRealSuperAdmin && pharmacies.length > 0 ? (
                <div className="flex items-center gap-2">
                  <Store size={15} className="hidden shrink-0 text-brand-600 sm:block" />
                  <select
                    aria-label="Select active pharmacy workspace"
                    value={activePharmacyId ?? ''}
                    onChange={(e) => setActivePharmacyId(e.target.value)}
                    className="max-w-[180px] truncate rounded-lg border border-transparent bg-transparent py-1 pr-6 text-sm font-bold text-[#123b33] outline-none transition hover:border-[#dce6e1] hover:bg-[#f6f9f7] focus:border-brand-500 sm:max-w-[260px]"
                  >
                    {pharmacies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <b className="block truncate text-sm text-[#123b33]">
                  {activePharmacy?.name ?? 'PharmaComply Workspace'}
                </b>
              )}
              <div className="truncate text-[11px] text-slate-500">
                {activePharmacy ? `${activePharmacy.city}, ${activePharmacy.state}` : 'Platform workspace'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Super Admin Role Preview Selector */}
            {isRealSuperAdmin && (
              <div className="hidden items-center gap-2 rounded-xl border border-[#dce6e1] bg-[#f7faf8] px-2.5 py-1.5 md:flex">
                <Eye size={14} className="text-brand-600" />
                <span className="text-[11px] font-semibold text-slate-500">Preview:</span>
                <select
                  aria-label="Preview workspace as role"
                  value={previewRoleId ?? user.roleId}
                  onChange={(e) => handlePreviewChange(e.target.value as SystemRoleId)}
                  className="bg-transparent text-xs font-bold text-[#123b33] outline-none"
                >
                  {previewRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* User Profile Dropdown */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                className="flex items-center gap-2.5 rounded-xl border border-[#dce6e1] bg-white px-2.5 py-1.5 text-left transition hover:bg-[#f4f8f6]"
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">
                  {getInitials(user.fullName)}
                </span>
                <div className="hidden sm:block">
                  <b className="block max-w-[130px] truncate text-xs text-[#123b33]">
                    {user.fullName}
                  </b>
                  <span className="block text-[10px] font-medium text-slate-500">
                    {actualRole?.name ?? user.roleId}
                  </span>
                </div>
                <ChevronDown size={14} className="hidden text-slate-400 sm:block" />
              </button>

              {profileMenuOpen && (
                <div className="pc-dropdown-enter absolute right-0 mt-2 w-72 overflow-hidden rounded-2xl border border-[#e4ece8] bg-white shadow-xl">
                  <div className="border-b border-[#eef3f1] bg-[#f8fbf9] px-4 py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <b className="truncate text-sm text-[#123b33]">{user.fullName}</b>
                      <Badge tone="teal">{actualRole?.name ?? user.roleId}</Badge>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">{user.email}</div>
                    <div className="mt-2 text-[11px] text-slate-400">
                      Session active (~{remainingMinutes} min remaining)
                    </div>
                  </div>

                  {/* Mobile Role Preview */}
                  {isRealSuperAdmin && (
                    <div className="border-b border-[#eef3f1] px-4 py-3 md:hidden">
                      <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <Eye size={12} /> Role Preview
                      </label>
                      <select
                        value={previewRoleId ?? user.roleId}
                        onChange={(e) => {
                          handlePreviewChange(e.target.value as SystemRoleId);
                          setProfileMenuOpen(false);
                        }}
                        className="w-full rounded-lg border border-[#d5e0db] bg-white px-2.5 py-2 text-xs font-semibold text-[#123b33]"
                      >
                        {previewRoles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="p-2">
                    {permissions.includes('settings.manage') && (
                      <Link
                        href="/admin/settings"
                        onClick={() => setProfileMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-[#f2f7f5]"
                      >
                        <Settings size={16} className="text-slate-400" />
                        Workspace Settings
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <LogOut size={16} />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 md:p-8">
          {(configError || connectionError) && (
            <div className="mb-5">
              <ErrorBanner
                message={configError || connectionError || 'Supabase connection error.'}
                onRetry={() => void refreshWorkspace()}
              />
            </div>
          )}
          {!isRealSuperAdmin &&
          user.roleId === 'pharmacy_owner' &&
          activePharmacy &&
          !activePharmacy.isActive ? (
            <UnauthorizedScreen
              title="Pharmacy deactivated"
              description={`Your assigned pharmacy (${activePharmacy.name}) is currently inactive. Access to the pharmacy dashboard and public pharmacy page is paused while all medicines, licences, pharmacists, and records remain safely preserved. Contact the PharmaComply Super Admin to reactivate your store.`}
              action={
                <Btn secondary onClick={handleLogout}>
                  <LogOut size={15} />
                  Sign out
                </Btn>
              }
            />
          ) : (
            <div key={pathname} className="pc-page-enter">
              {children}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
