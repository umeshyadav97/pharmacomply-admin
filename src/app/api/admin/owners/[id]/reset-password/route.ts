import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin, getTrustedSiteOrigin } from '@/lib/security';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Owner ID is required.' }, { status: 400 });
  }

  const rate = checkRateLimit(`reset-password:${auth.user.id}:${id}`, 5, 15 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many reset emails requested. Please try again later.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const { data: target, error: fetchError } = await auth.admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', id)
    .single<{
      id: string;
      full_name: string;
      role: 'super_admin' | 'pharmacy_owner';
      pharmacy_id: string | null;
    }>();

  if (fetchError || !target) {
    return NextResponse.json({ error: 'Owner account not found.' }, { status: 404 });
  }

  const { data: authUserData, error: userFetchError } =
    await auth.admin.auth.admin.getUserById(id);
  const email = authUserData?.user?.email;

  if (userFetchError || !email) {
    return NextResponse.json(
      { error: 'Unable to locate email address for this Supabase Auth account.' },
      { status: 404 },
    );
  }

  const origin = getTrustedSiteOrigin(request);
  const redirectTo = `${origin.replace(/\/+$/, '')}/admin/login?reset=1`;

  const { error: resetError } = await auth.supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });

  if (resetError) {
    console.error('[reset-password] failed:', resetError.message);
    return NextResponse.json(
      { error: 'Unable to send password reset email right now.' },
      { status: 400 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: target.pharmacy_id,
    actorId: auth.user.id,
    action: 'owner.password_reset_sent',
    entityType: 'profile',
    entityId: id,
    details: {
      ownerName: target.full_name,
      ownerEmail: email,
    },
  });

  return NextResponse.json({
    sent: true,
    email,
    message: `Password reset email sent to ${email}.`,
  });
}
