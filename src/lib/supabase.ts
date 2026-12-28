import { createBrowserClient } from '@supabase/ssr';
import { getSupabasePublicConfig, MISSING_SUPABASE_CONFIG_ERROR } from '@/lib/supabase/config';

export { isSupabaseConfigured, isLocalDemoFallbackAllowed } from '@/lib/supabase/config';

export function createSupabase() {
  const config = getSupabasePublicConfig();
  if (!config) {
    throw new Error(MISSING_SUPABASE_CONFIG_ERROR);
  }
  return createBrowserClient(config.url, config.anonKey);
}
