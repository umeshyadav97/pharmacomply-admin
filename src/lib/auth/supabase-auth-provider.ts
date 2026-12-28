import { AuthProvider, AuthResult, LoginCredentials } from '@/lib/auth/auth-provider';
import { createSupabase } from '@/lib/supabase';
import { AuthSession, SystemRoleId, UserAccount } from '@/lib/types';

interface ProfileRow {
  id: string;
  full_name: string | null;
  role: string;
  pharmacy_id: string | null;
  created_at?: string;
  updated_at?: string;
}

function isValidRole(role: string): role is SystemRoleId {
  return role === 'super_admin' || role === 'pharmacy_owner';
}

function isUserBanned(user: { banned_until?: string | null }): boolean {
  if (!user.banned_until) return false;
  const ts = Date.parse(user.banned_until);
  return !Number.isNaN(ts) && ts > Date.now();
}

/**
 * Production Supabase Auth implementation of AuthProvider.
 * Always loads role and pharmacy_id from `public.profiles` (never from browser state).
 * Note: live `public.profiles` does not have an `is_active` column; suspension is
 * enforced via Supabase Auth `banned_until`.
 */
export class SupabaseAuthProvider implements AuthProvider {
  readonly kind = 'supabase' as const;

  async ensureCredentialsSeeded(): Promise<void> {
    // No-op: credentials are managed exclusively by Supabase Auth.
  }

  async login(credentials: LoginCredentials): Promise<AuthResult> {
    const supabase = createSupabase();
    const email = credentials.email.trim().toLowerCase();

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: credentials.password,
    });

    if (error || !data.user || !data.session) {
      return {
        success: false,
        error: error?.message || 'Invalid email or password.',
      };
    }

    if (isUserBanned(data.user as { banned_until?: string | null })) {
      await supabase.auth.signOut();
      return {
        success: false,
        error: 'This account is currently suspended. Contact the Super Admin.',
      };
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .eq('id', data.user.id)
      .single<ProfileRow>();

    if (profileError || !profile) {
      await supabase.auth.signOut();
      return {
        success: false,
        error:
          profileError?.message ||
          'No profile record found for this account in Supabase. Contact the Super Admin.',
      };
    }

    if (!isValidRole(profile.role)) {
      await supabase.auth.signOut();
      return {
        success: false,
        error: `Unsupported account role "${profile.role}".`,
      };
    }

    if (profile.role === 'pharmacy_owner' && !profile.pharmacy_id) {
      await supabase.auth.signOut();
      return {
        success: false,
        error: 'No pharmacy is assigned to this owner account. Contact the Super Admin.',
      };
    }

    const now = new Date().toISOString();
    const fullName = profile.full_name?.trim() || data.user.email || 'User';
    const expiresAt = data.session.expires_at
      ? new Date(data.session.expires_at * 1000).toISOString()
      : new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const session: AuthSession = {
      userId: data.user.id,
      email: data.user.email ?? email,
      fullName,
      roleId: profile.role,
      pharmacyId: profile.role === 'super_admin' ? null : profile.pharmacy_id,
      issuedAt: now,
      expiresAt,
      token: data.session.access_token,
      provider: 'supabase',
    };

    const userAccount: UserAccount = {
      id: data.user.id,
      fullName,
      email: data.user.email ?? email,
      roleId: profile.role,
      pharmacyId: profile.role === 'super_admin' ? null : profile.pharmacy_id,
      status: 'active',
      jobTitle: profile.role === 'super_admin' ? 'Platform Administrator' : 'Pharmacy Owner',
      lastLoginAt: data.user.last_sign_in_at ?? now,
      createdAt: profile.created_at ?? data.user.created_at ?? now,
      updatedAt: profile.updated_at ?? now,
    };

    return {
      success: true,
      session,
      user: userAccount,
    };
  }

  async logout(): Promise<void> {
    const supabase = createSupabase();
    await supabase.auth.signOut();
  }

  async getSession(): Promise<{ session: AuthSession | null; expired: boolean }> {
    const supabase = createSupabase();

    // getUser() validates the JWT with Supabase Auth (never trusts local cookie alone).
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return { session: null, expired: false };
    }

    if (isUserBanned(user as { banned_until?: string | null })) {
      await supabase.auth.signOut();
      return { session: null, expired: false };
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id')
      .eq('id', user.id)
      .single<ProfileRow>();

    if (profileError || !profile || !isValidRole(profile.role)) {
      return { session: null, expired: false };
    }

    const {
      data: { session: rawSession },
    } = await supabase.auth.getSession();

    const now = new Date().toISOString();
    const expiresAt = rawSession?.expires_at
      ? new Date(rawSession.expires_at * 1000).toISOString()
      : new Date(Date.now() + 60 * 60 * 1000).toISOString();

    return {
      expired: false,
      session: {
        userId: user.id,
        email: user.email ?? '',
        fullName: profile.full_name?.trim() || user.email || 'User',
        roleId: profile.role,
        pharmacyId: profile.role === 'super_admin' ? null : profile.pharmacy_id,
        issuedAt: now,
        expiresAt,
        token: rawSession?.access_token ?? '',
        provider: 'supabase',
      },
    };
  }

  async refreshSession(): Promise<AuthSession | null> {
    const supabase = createSupabase();
    const { error } = await supabase.auth.refreshSession();
    if (error) return null;
    const { session } = await this.getSession();
    return session;
  }

  async setPassword(): Promise<void> {
    throw new Error(
      'Admin password resets must run through the server-side Supabase Auth reset flow.',
    );
  }

  async changeOwnPassword(
    _userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ success: boolean; error?: string }> {
    const res = await fetch('/api/admin/account/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      return { success: false, error: body.error || 'Unable to update password.' };
    }
    return { success: true };
  }

  async syncCredentialEmail(): Promise<void> {
    // Email changes are synced server-side via Supabase Admin API.
  }
}

export const supabaseAuthProvider: AuthProvider = new SupabaseAuthProvider();
