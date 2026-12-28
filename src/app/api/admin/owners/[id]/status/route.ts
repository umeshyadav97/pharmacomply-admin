import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

export async function PATCH(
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

  if (id === auth.user.id) {
    return NextResponse.json(
      { error: 'You cannot suspend the currently logged-in Super Admin account.' },
      { status: 400 },
    );
  }

  let body: { status?: string };
  try {
    body = (await request.json()) as { status?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const normalized =
    body.status === 'active'
      ? 'active'
      : body.status === 'inactive' || body.status === 'suspended'
        ? 'suspended'
        : null;

  if (!normalized) {
    return NextResponse.json(
      { error: 'Status must be "active" or "suspended".' },
      { status: 400 },
    );
  }

  const nextIsActive = normalized === 'active';

  const { data: target, error: fetchError } = await auth.admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', id)
    .single<{
      id: string;
      full_name: string | null;
      role: 'super_admin' | 'pharmacy_owner';
      pharmacy_id: string | null;
    }>();

  if (fetchError || !target) {
    return NextResponse.json({ error: 'Owner account not found.' }, { status: 404 });
  }

  if (target.role === 'super_admin') {
    return NextResponse.json(
      { error: 'Super Admin accounts cannot be suspended from Owners & Accounts.' },
      { status: 403 },
    );
  }

  // Note: live `profiles` does not have an `is_active` column, so suspension is
  // enforced directly at the Supabase Auth layer via `ban_duration`.
  const { error: authErr } = await auth.admin.auth.admin.updateUserById(id, {
    ban_duration: nextIsActive ? 'none' : '876000h',
  });
  if (authErr) {
    console.error('[owner-status] auth ban update failed:', authErr.message);
    return NextResponse.json({ error: 'Unable to update owner account status.' }, { status: 500 });
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: target.pharmacy_id,
    actorId: auth.user.id,
    action: nextIsActive ? 'owner.reactivated' : 'owner.suspended',
    entityType: 'profile',
    entityId: id,
    details: {
      ownerName: target.full_name,
      newActive: nextIsActive,
      method: 'supabase_auth_ban',
    },
  });

  return NextResponse.json({
    id,
    status: nextIsActive ? 'active' : 'inactive',
    isActive: nextIsActive,
  });
}
