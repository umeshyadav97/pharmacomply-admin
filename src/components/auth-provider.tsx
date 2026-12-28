'use client';

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { authProvider as localAuthProvider } from '@/lib/auth/local-auth-provider';
import { supabaseAuthProvider } from '@/lib/auth/supabase-auth-provider';
import {
  isLocalDemoMode,
  isSupabaseConfigured,
  isSupabaseMode,
  MISSING_SUPABASE_CONFIG_ERROR,
} from '@/lib/supabase/config';

const useSupabase = isSupabaseMode();
const activeAuthProvider = useSupabase ? supabaseAuthProvider : localAuthProvider;
import {
  getUserPermissions,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  isSuperAdminRole,
  resolveAccessiblePharmacyId,
} from '@/lib/auth/permissions';
import { ensureDemoDataSeeded, repositories, resetDemoData } from '@/lib/repositories';
import {
  AuditActor,
  AuditModule,
  AuthSession,
  PermissionKey,
  Pharmacy,
  Role,
  SystemRoleId,
  UserAccount,
} from '@/lib/types';

interface WorkspaceContextValue {
  ready: boolean;
  configError: string | null;
  connectionError: string | null;
  session: AuthSession | null;
  sessionExpired: boolean;
  user: UserAccount | null;
  roles: Role[];
  pharmacies: Pharmacy[];
  actualRole: Role | null;
  effectiveRole: Role | null;
  previewRoleId: SystemRoleId | null;
  isPreviewing: boolean;
  isRealSuperAdmin: boolean;
  isOwnerView: boolean;
  permissions: PermissionKey[];
  activePharmacyId: string | null;
  activePharmacy: Pharmacy | null;
  dataRevision: number;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  clearSessionExpiredNotice: () => void;
  setPreviewRole: (roleId: SystemRoleId | null) => void;
  setActivePharmacyId: (pharmacyId: string) => void;
  refreshWorkspace: () => Promise<void>;
  resetAllDemoData: (preserveSession?: boolean) => Promise<void>;
  can: (permission: PermissionKey) => boolean;
  canAny: (permissions: PermissionKey[]) => boolean;
  canAll: (permissions: PermissionKey[]) => boolean;
  logAction: (params: {
    pharmacyId: string | null;
    action: string;
    module: AuditModule;
    entityType: string;
    entityId: string;
    summary: string;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
  }) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);
  const [previewRoleId, setPreviewRoleId] = useState<SystemRoleId | null>(null);
  const [requestedPharmacyId, setRequestedPharmacyId] = useState<string | null>(null);
  const [dataRevision, setDataRevision] = useState(0);

  const loadWorkspace = useCallback(async () => {
    setConfigError(null);
    setConnectionError(null);

    // Strictly never fall back to local demo data when Supabase mode is active.
    if (useSupabase && !isSupabaseConfigured()) {
      setConfigError(MISSING_SUPABASE_CONFIG_ERROR);
      setSession(null);
      setUser(null);
      setPharmacies([]);
      setReady(true);
      return;
    }

    if (!useSupabase && isLocalDemoMode()) {
      ensureDemoDataSeeded();
      await activeAuthProvider.ensureCredentialsSeeded();
    }

    try {
      const sessionState = await activeAuthProvider.getSession();

      if (sessionState.expired) {
        setSessionExpired(true);
      }

      if (sessionState.session) {
        const [rolesList, pharmaciesList, liveUser] = await Promise.all([
          repositories.roles.list(),
          repositories.pharmacies.list(),
          repositories.users.getById(sessionState.session.userId),
        ]);
        setRoles(rolesList);
        setPharmacies(pharmaciesList);
        setSession(sessionState.session);
        setUser(
          liveUser ?? {
            id: sessionState.session.userId,
            fullName: sessionState.session.fullName,
            email: sessionState.session.email,
            roleId: sessionState.session.roleId,
            pharmacyId: sessionState.session.pharmacyId,
            status: 'active',
            createdAt: sessionState.session.issuedAt,
            updatedAt: sessionState.session.issuedAt,
          },
        );
      } else {
        const rolesList = await repositories.roles.list();
        setRoles(rolesList);
        setPharmacies([]);
        setSession(null);
        setUser(null);
        setPreviewRoleId(null);
      }
    } catch (err) {
      setConnectionError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to Supabase database.',
      );
    } finally {
      setDataRevision((n) => n + 1);
      setReady(true);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Periodically check session expiry while tab stays open.
  useEffect(() => {
    if (!session) return;
    const interval = setInterval(async () => {
      const state = await activeAuthProvider.getSession();
      if (state.expired) {
        setSession(null);
        setUser(null);
        setPreviewRoleId(null);
        setSessionExpired(true);
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [session]);

  const actualRole = useMemo(
    () => (user ? roles.find((r) => r.id === user.roleId) ?? null : null),
    [user, roles],
  );

  const isRealSuperAdmin = useMemo(
    () => isSuperAdminRole(user?.roleId, roles),
    [user, roles],
  );

  const activePreviewRoleId = isRealSuperAdmin && previewRoleId && previewRoleId !== user?.roleId
    ? previewRoleId
    : null;

  const effectiveRole = useMemo(() => {
    if (!user) return null;
    const targetId = activePreviewRoleId ?? user.roleId;
    return roles.find((r) => r.id === targetId) ?? actualRole;
  }, [user, roles, activePreviewRoleId, actualRole]);

  const permissions = useMemo(
    () => getUserPermissions(user, roles, activePreviewRoleId),
    [user, roles, activePreviewRoleId],
  );

  const activePharmacyId = useMemo(
    () =>
      resolveAccessiblePharmacyId(
        user,
        requestedPharmacyId,
        roles,
        pharmacies.map((p) => p.id),
      ),
    [user, requestedPharmacyId, roles, pharmacies],
  );

  const activePharmacy = useMemo(
    () => pharmacies.find((p) => p.id === activePharmacyId) ?? null,
    [pharmacies, activePharmacyId],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      if (useSupabase && !isSupabaseConfigured()) {
        return { success: false, error: MISSING_SUPABASE_CONFIG_ERROR };
      }
      if (!useSupabase && isLocalDemoMode()) {
        ensureDemoDataSeeded();
      }
      const result = await activeAuthProvider.login({ email, password });
      if (!result.success || !result.session || !result.user) {
        return { success: false, error: result.error ?? 'Sign in failed.' };
      }

      setConnectionError(null);
      setSessionExpired(false);
      setPreviewRoleId(null);
      setRequestedPharmacyId(result.user.pharmacyId);
      setSession(result.session);
      setUser(result.user);

      try {
        const [rolesList, pharmaciesList] = await Promise.all([
          repositories.roles.list(),
          repositories.pharmacies.list(),
        ]);
        setRoles(rolesList);
        setPharmacies(pharmaciesList);

        if (!useSupabase) {
          const actorRole =
            rolesList.find((r) => r.id === result.user!.roleId)?.name ?? result.user.roleId;
          await repositories.audit.log({
            pharmacyId: result.user.pharmacyId,
            actor: {
              id: result.user.id,
              name: result.user.fullName,
              email: result.user.email,
              role: actorRole,
            },
            action: 'auth.login',
            module: 'auth',
            entityType: 'session',
            entityId: result.user.id,
            summary: `${result.user.fullName} signed in.`,
          });
        } else {
          // Record authenticated login event server-side into `public.audit_logs`.
          void fetch('/api/admin/audit/login', { method: 'POST' }).catch(() => {});
        }
      } catch (err) {
        setConnectionError(
          err instanceof Error ? err.message : 'Unable to load workspace from Supabase.',
        );
      }

      setDataRevision((n) => n + 1);
      return { success: true };
    },
    [],
  );

  const logout = useCallback(async () => {
    if (user && !useSupabase) {
      await repositories.audit.log({
        pharmacyId: user.pharmacyId,
        actor: {
          id: user.id,
          name: user.fullName,
          email: user.email,
          role: actualRole?.name ?? user.roleId,
        },
        action: 'auth.logout',
        module: 'auth',
        entityType: 'session',
        entityId: user.id,
        summary: `${user.fullName} signed out.`,
      });
    }
    await activeAuthProvider.logout();
    setSession(null);
    setUser(null);
    setPharmacies([]);
    setPreviewRoleId(null);
    setRequestedPharmacyId(null);
    setDataRevision((n) => n + 1);
  }, [user, actualRole]);

  const setPreviewRole = useCallback(
    (roleId: SystemRoleId | null) => {
      // Strictly restricted to real Super Admin; never mutates stored user.roleId.
      if (!isRealSuperAdmin) return;
      if (!roleId || roleId === user?.roleId) {
        setPreviewRoleId(null);
        return;
      }
      if (roleId === 'pharmacy_owner') {
        setPreviewRoleId('pharmacy_owner');
      }
    },
    [isRealSuperAdmin, user?.roleId],
  );

  const setActivePharmacyId = useCallback(
    (pharmacyId: string) => {
      // Non-Super Admins can never switch outside their assigned pharmacy.
      if (!isRealSuperAdmin) return;
      if (pharmacies.some((p) => p.id === pharmacyId)) {
        setRequestedPharmacyId(pharmacyId);
      }
    },
    [isRealSuperAdmin, pharmacies],
  );

  const logAction = useCallback(
    async (params: {
      pharmacyId: string | null;
      action: string;
      module: AuditModule;
      entityType: string;
      entityId: string;
      summary: string;
      previousValue?: Record<string, unknown> | null;
      newValue?: Record<string, unknown> | null;
    }) => {
      if (!user) return;
      const actor: AuditActor = {
        id: user.id,
        name: user.fullName,
        email: user.email,
        role: actualRole?.name ?? user.roleId,
      };
      await repositories.audit.log({ ...params, actor });
      setDataRevision((n) => n + 1);
    },
    [user, actualRole],
  );

  const resetAllDemoData = useCallback(
    async (preserveSession = true) => {
      if (useSupabase) return;
      resetDemoData({ preserveSession });
      await activeAuthProvider.ensureCredentialsSeeded();
      setPreviewRoleId(null);
      await loadWorkspace();
    },
    [loadWorkspace],
  );

  const isOwnerView = effectiveRole?.id === 'pharmacy_owner';

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      ready,
      configError,
      connectionError,
      session,
      sessionExpired,
      user,
      roles,
      pharmacies,
      actualRole,
      effectiveRole,
      previewRoleId: activePreviewRoleId,
      isPreviewing: Boolean(activePreviewRoleId),
      isRealSuperAdmin,
      isOwnerView,
      permissions,
      activePharmacyId,
      activePharmacy,
      dataRevision,
      login,
      logout,
      clearSessionExpiredNotice: () => setSessionExpired(false),
      setPreviewRole,
      setActivePharmacyId,
      refreshWorkspace: loadWorkspace,
      resetAllDemoData,
      can: (permission) => hasPermission(permissions, permission),
      canAny: (required) => hasAnyPermission(permissions, required),
      canAll: (required) => hasAllPermissions(permissions, required),
      logAction,
    }),
    [
      ready,
      configError,
      connectionError,
      session,
      sessionExpired,
      user,
      roles,
      pharmacies,
      actualRole,
      effectiveRole,
      activePreviewRoleId,
      isRealSuperAdmin,
      isOwnerView,
      permissions,
      activePharmacyId,
      activePharmacy,
      dataRevision,
      login,
      logout,
      setPreviewRole,
      setActivePharmacyId,
      loadWorkspace,
      resetAllDemoData,
      logAction,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
