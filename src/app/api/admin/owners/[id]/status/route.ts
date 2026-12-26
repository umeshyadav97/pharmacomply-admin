import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

export async function PATCH(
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
    .select('id, full_name, role, pharmacy_id, is_active')
    .eq('id', id)
    .single<{
      id: string;
      full_name: string;
      role: 'super_admin' | 'pharmacy_owner';
      pharmacy_id: string | null;
      is_active: boolean;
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

  if (nextIsActive && target.pharmacy_id) {
    const { data: conflictingOwner } = await auth.admin
      .from('profiles')
      .select('id, full_name')
      .eq('role', 'pharmacy_owner')
      .eq('is_active', true)
      .eq('pharmacy_id', target.pharmacy_id)
      .neq('id', id)
      .maybeSingle<{ id: string; full_name: string }>();

    if (conflictingOwner) {
      return NextResponse.json(
        {
          error: `This pharmacy already has an active owner (${conflictingOwner.full_name}). Suspend that account first before reactivating.`,
        },
        { status: 409 },
      );
    }
  }

  // Ban/unban at the Supabase Auth layer so suspended owners cannot mint new sessions.
  const { error: authErr } = await auth.admin.auth.admin.updateUserById(id, {
    ban_duration: nextIsActive ? 'none' : '876000h',
  });
  if (authErr) {
    return NextResponse.json({ error: authErr.message }, { status: 500 });
  }

  const { error: profileErr } = await auth.admin
    .from('profiles')
    .update({ is_active: nextIsActive, updated_at: new Date().toISOString() })
    .eq('id', id);

  if (profileErr) {
    return NextResponse.json({ error: profileErr.message }, { status: 500 });
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: target.pharmacy_id,
    actorId: auth.user.id,
    action: nextIsActive ? 'owner.reactivated' : 'owner.suspended',
    entityType: 'profile',
    entityId: id,
    details: {
      ownerName: target.full_name,
      previousActive: target.is_active,
      newActive: nextIsActive,
    },
  });

  return NextResponse.json({
    id,
    status: nextIsActive ? 'active' : 'inactive',
    isActive: nextIsActive,
  });
}
