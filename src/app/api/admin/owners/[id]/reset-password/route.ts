import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Owner ID is required.' }, { status: 400 });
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

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL ||
    request.headers.get('origin') ||
    request.nextUrl.origin;
  const redirectTo = `${origin.replace(/\/+$/, '')}/admin/login?reset=1`;

  const { error: resetError } = await auth.supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });

  if (resetError) {
    return NextResponse.json({ error: resetError.message }, { status: 400 });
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
