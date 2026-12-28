import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  CallerProfile,
  createSupabaseServer,
  isAuthUserBanned,
  writeServerAuditLog,
} from '@/lib/supabase/server';

/**
 * Records authenticated login events server-side into `public.audit_logs`.
 * Never accepts caller-supplied actor IDs, roles, emails, or passwords.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ skipped: true });
  }

  const supabase = await createSupabaseServer();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (isAuthUserBanned(user)) {
    return NextResponse.json({ error: 'This account is currently suspended.' }, { status: 403 });
  }

  const rate = checkRateLimit(`audit-login:${user.id}`, 20, 5 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json({ skipped: true }, { status: 429 });
  }

  const admin = createSupabaseAdmin();
  const { data: profile } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', user.id)
    .maybeSingle<CallerProfile>();

  await writeServerAuditLog(admin, {
    pharmacyId: profile?.pharmacy_id ?? null,
    actorId: user.id,
    module: 'auth',
    action: 'auth.login',
    entityType: 'session',
    entityId: user.id,
    summary: `${profile?.full_name || user.email || 'User'} signed in.`,
  });

  return NextResponse.json({ recorded: true });
}
