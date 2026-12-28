import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin, getClientIp } from '@/lib/security';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getSupabasePublicConfig } from '@/lib/supabase/config';
import {
  createSupabaseServer,
  isAuthUserBanned,
  writeServerAuditLog,
} from '@/lib/supabase/server';

const MAX_PASSWORD_LENGTH = 128;

export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Authentication service is not configured.' },
      { status: 503 },
    );
  }

  const supabase = await createSupabaseServer();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user || !user.email) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (isAuthUserBanned(user)) {
    return NextResponse.json({ error: 'This account is currently suspended.' }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rate = checkRateLimit(`change-password:${user.id}:${ip}`, 5, 15 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many password change attempts. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  let body: { currentPassword?: string; newPassword?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword) {
    return NextResponse.json({ error: 'Current password is required.' }, { status: 400 });
  }
  if (newPassword.length < 8) {
    return NextResponse.json(
      { error: 'New password must be at least 8 characters.' },
      { status: 400 },
    );
  }
  if (newPassword.length > MAX_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `New password must be at most ${MAX_PASSWORD_LENGTH} characters.` },
      { status: 400 },
    );
  }
  if (currentPassword === newPassword) {
    return NextResponse.json(
      { error: 'New password must be different from the current password.' },
      { status: 400 },
    );
  }

  const publicConfig = getSupabasePublicConfig();
  if (!publicConfig) {
    return NextResponse.json({ error: 'Authentication service is not configured.' }, { status: 503 });
  }

  // Verify current password using an ephemeral client so failed attempts never corrupt session cookies.
  const verifier = createClient(publicConfig.url, publicConfig.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: verifyErr } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (verifyErr) {
    return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 400 });
  }

  const admin = createSupabaseAdmin();
  const { error: updateErr } = await admin.auth.admin.updateUserById(user.id, {
    password: newPassword,
  });
  if (updateErr) {
    console.error('[change-password] auth update failed:', updateErr.message);
    return NextResponse.json(
      { error: 'Unable to update password right now. Please try again.' },
      { status: 400 },
    );
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('pharmacy_id')
    .eq('id', user.id)
    .maybeSingle<{ pharmacy_id: string | null }>();

  await writeServerAuditLog(admin, {
    pharmacyId: profile?.pharmacy_id ?? null,
    actorId: user.id,
    action: 'auth.password_changed',
    entityType: 'user',
    entityId: user.id,
    details: { method: 'supabase_auth' },
  });

  return NextResponse.json({ updated: true });
}
