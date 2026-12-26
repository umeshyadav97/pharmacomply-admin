import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';

export interface CallerProfile {
  id: string;
  full_name: string;
  role: 'super_admin' | 'pharmacy_owner';
  pharmacy_id: string | null;
  is_active: boolean;
}

export async function createSupabaseServer(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY.');
  }

  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Called inside a Server Component where setting cookies is disallowed.
        }
      },
    },
  });
}

export type SuperAdminAuthResult =
  | {
      ok: true;
      supabase: SupabaseClient;
      admin: SupabaseClient;
      user: User;
      profile: CallerProfile;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

/**
 * Verifies on the server that the request comes from an authenticated, active Super Admin
 * before any privileged owner or pharmacy action executes.
 */
export async function requireSuperAdmin(): Promise<SuperAdminAuthResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
    };
  }

  const supabase = await createSupabaseServer();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Sign in with a Supabase Super Admin account.',
    };
  }

  const admin = createSupabaseAdmin();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id, is_active')
    .eq('id', user.id)
    .single<CallerProfile>();

  if (profileError || !profile || !profile.is_active || profile.role !== 'super_admin') {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: only an active Super Admin can perform this action.',
    };
  }

  return { ok: true, supabase, admin, user, profile };
}

/**
 * Verifies on the server that the caller is an authenticated, active Super Admin
 * OR the active Pharmacy Owner assigned strictly to `targetPharmacyId`.
 */
export async function requirePharmacyAccess(
  targetPharmacyId: string,
): Promise<SuperAdminAuthResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
    };
  }

  const supabase = await createSupabaseServer();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required.',
    };
  }

  const admin = createSupabaseAdmin();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id, is_active')
    .eq('id', user.id)
    .single<CallerProfile>();

  if (profileError || !profile || !profile.is_active) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: active account required.',
    };
  }

  const isSuperAdmin = profile.role === 'super_admin';
  const isAssignedOwner =
    profile.role === 'pharmacy_owner' && profile.pharmacy_id === targetPharmacyId;

  if (!isSuperAdmin && !isAssignedOwner) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: you cannot access or modify another pharmacy’s settings.',
    };
  }

  return { ok: true, supabase, admin, user, profile };
}

export async function writeServerAuditLog(
  admin: SupabaseClient,
  entry: {
    pharmacyId: string | null;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    details: Record<string, unknown>;
  },
): Promise<void> {
  await admin.from('audit_logs').insert({
    pharmacy_id: entry.pharmacyId,
    actor_id: entry.actorId,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    details: entry.details,
  });
}
