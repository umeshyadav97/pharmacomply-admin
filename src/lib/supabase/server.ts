import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getSupabasePublicConfig, MISSING_SUPABASE_CONFIG_ERROR } from '@/lib/supabase/config';

/**
 * Matches the existing live `public.profiles` schema in `pharmacomply-dev`.
 * NOTE: `profiles` does NOT have an `is_active` column — do not select or filter on it.
 */
export interface CallerProfile {
  id: string;
  full_name: string | null;
  role: 'super_admin' | 'pharmacy_owner';
  pharmacy_id: string | null;
}

export function isAuthUserBanned(user: User): boolean {
  const bannedUntil = (user as { banned_until?: string | null }).banned_until;
  if (!bannedUntil) return false;
  const ts = Date.parse(bannedUntil);
  return !Number.isNaN(ts) && ts > Date.now();
}

export async function createSupabaseServer(): Promise<SupabaseClient> {
  const config = getSupabasePublicConfig();
  if (!config) {
    throw new Error(MISSING_SUPABASE_CONFIG_ERROR);
  }

  const cookieStore = await cookies();
  return createServerClient(config.url, config.anonKey, {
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
          // Called inside a Server Component where mutating cookies is disallowed.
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
 * Verifies on the server that the request comes from an authenticated, non-banned Super Admin
 * using the real `public.profiles` row (never trusting browser-supplied role or pharmacy ID).
 */
export async function requireSuperAdmin(): Promise<SuperAdminAuthResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.',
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

  if (isAuthUserBanned(user)) {
    return {
      ok: false,
      status: 403,
      error: 'This account is currently suspended.',
    };
  }

  // Load role using the caller's own session first (respecting RLS).
  const { data: rlsProfile, error: rlsError } = await supabase
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', user.id)
    .single<CallerProfile>();

  const admin = createSupabaseAdmin();
  const profile =
    !rlsError && rlsProfile
      ? rlsProfile
      : (
          await admin
            .from('profiles')
            .select('id, full_name, role, pharmacy_id')
            .eq('id', user.id)
            .single<CallerProfile>()
        ).data;

  if (!profile || profile.role !== 'super_admin') {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: only a Super Admin can perform this action.',
    };
  }

  return { ok: true, supabase, admin, user, profile };
}

/**
 * Verifies on the server that the caller is an authenticated Super Admin
 * OR the Pharmacy Owner assigned strictly to `targetPharmacyId`.
 */
export async function requirePharmacyAccess(
  targetPharmacyId: string,
): Promise<SuperAdminAuthResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.',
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

  if (isAuthUserBanned(user)) {
    return {
      ok: false,
      status: 403,
      error: 'This account is currently suspended.',
    };
  }

  const { data: rlsProfile, error: rlsError } = await supabase
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', user.id)
    .single<CallerProfile>();

  const admin = createSupabaseAdmin();
  const profile =
    !rlsError && rlsProfile
      ? rlsProfile
      : (
          await admin
            .from('profiles')
            .select('id, full_name, role, pharmacy_id')
            .eq('id', user.id)
            .single<CallerProfile>()
        ).data;

  if (!profile) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: profile record not found.',
    };
  }

  const isSuperAdmin = profile.role === 'super_admin';
  const isAssignedOwner =
    profile.role === 'pharmacy_owner' && profile.pharmacy_id === targetPharmacyId;

  if (!isSuperAdmin && !isAssignedOwner) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: you cannot access or modify another pharmacy’s records.',
    };
  }

  return { ok: true, supabase, admin, user, profile };
}

const AUDIT_SENSITIVE_KEY_RE =
  /password|secret|token|service.?role|api.?key|authorization|credential|hash/i;

const AUDIT_SENSITIVE_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\bsb_secret_[A-Za-z0-9_-]{8,}\b/gi, '[REDACTED_KEY]'],
  [/(password|secret|token|api[_-]?key|service[_-]?role[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]'],
];

function redactAuditText(text: string): string {
  let result = text;
  for (const [pattern, replacement] of AUDIT_SENSITIVE_VALUE_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function redactAuditValue(value: unknown): unknown {
  if (typeof value === 'string') return redactAuditText(value);
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item));
  if (value && typeof value === 'object') {
    return redactAuditData(value as Record<string, unknown>);
  }
  return value;
}

function redactAuditData(
  value?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (AUDIT_SENSITIVE_KEY_RE.test(k)) continue;
    out[k] = redactAuditValue(v);
  }
  return Object.keys(out).length > 0 ? out : null;
}

export interface AuditWriteResult {
  ok: boolean;
  code?: string;
  error?: string;
}

export async function writeServerAuditLog(
  admin: SupabaseClient,
  entry: {
    pharmacyId: string | null;
    actorId: string;
    module?: string;
    action: string;
    entityType: string;
    entityId: string;
    summary?: string;
    beforeData?: Record<string, unknown> | null;
    afterData?: Record<string, unknown> | null;
    details?: Record<string, unknown> | null;
  },
): Promise<AuditWriteResult> {
  const derivedModule = (entry.module || entry.action.split('.')[0] || 'system').toLowerCase();
  const rawSummary =
    entry.summary?.trim() || `${entry.action.replace(/[._]/g, ' ')} (${entry.entityId})`;
  const derivedSummary = redactAuditText(rawSummary).slice(0, 400);
  const safeBefore = redactAuditData(entry.beforeData ?? null);
  const safeAfter = redactAuditData(entry.afterData ?? entry.details ?? null);

  // Writes strictly to the single canonical `public.audit_logs` table.
  // Never logs passwords, tokens, or secrets. Logs failures clearly server-side
  // without breaking the caller's already-committed business action.
  const { error } = await admin.from('audit_logs').insert({
    pharmacy_id: entry.pharmacyId,
    actor_id: entry.actorId,
    module: derivedModule,
    action: entry.action,
    entity_type: entry.entityType,
    record_id: entry.entityId,
    summary: derivedSummary,
    before_data: safeBefore,
    after_data: safeAfter,
  });

  if (error) {
    console.error('[audit_logs] write failed:', {
      code: error.code,
      message: error.message,
      module: derivedModule,
      action: entry.action,
      entityType: entry.entityType,
    });
    return { ok: false, code: error.code, error: error.message };
  }

  return { ok: true };
}
