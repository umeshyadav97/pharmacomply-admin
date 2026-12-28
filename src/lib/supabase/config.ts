/**
 * Explicit environment-based provider selection for clean separation between:
 * - `local_demo`: existing LocalAuthProvider + Local*Repository (localStorage)
 * - `supabase`: real SupabaseAuthProvider + Supabase*Repository (PostgreSQL + RLS)
 *
 * Switching modes NEVER deletes or modifies local demo data.
 * Supabase mode NEVER automatically falls back to local demo data.
 */
export type DataProviderMode = 'local_demo' | 'supabase';

export function getSupabasePublicConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabasePublicConfig() !== null;
}

export function getDataProviderMode(): DataProviderMode {
  const explicit = process.env.NEXT_PUBLIC_DATA_PROVIDER?.trim().toLowerCase();
  if (explicit === 'local_demo') return 'local_demo';
  if (explicit === 'supabase') return 'supabase';

  // Sensible defaults when NEXT_PUBLIC_DATA_PROVIDER is omitted:
  if (isSupabaseConfigured()) return 'supabase';
  if (process.env.NODE_ENV === 'development') return 'local_demo';
  return 'supabase';
}

export function isSupabaseMode(): boolean {
  return getDataProviderMode() === 'supabase';
}

export function isLocalDemoMode(): boolean {
  return getDataProviderMode() === 'local_demo';
}

/** @deprecated Use `isLocalDemoMode()` for explicit mode checks. */
export function isLocalDemoFallbackAllowed(): boolean {
  return isLocalDemoMode();
}

export const MISSING_SUPABASE_CONFIG_ERROR =
  'Supabase mode is active, but NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are not configured (also set server-only SUPABASE_SERVICE_ROLE_KEY for admin API routes).';
