import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface TargetProfile {
  id: string;
  full_name: string | null;
  role: 'super_admin' | 'pharmacy_owner';
  pharmacy_id: string | null;
}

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

  let body: { fullName?: string; email?: string; pharmacyId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const fullName = body.fullName?.trim();
  const email = body.email?.trim().toLowerCase();
  const pharmacyId = body.pharmacyId?.trim();

  if (!fullName) {
    return NextResponse.json({ error: 'Owner full name is required.' }, { status: 400 });
  }
  if (email && !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  const { data: target, error: fetchError } = await auth.admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', id)
    .single<TargetProfile>();

  if (fetchError || !target) {
    return NextResponse.json({ error: 'Owner account not found.' }, { status: 404 });
  }
  if (target.role !== 'pharmacy_owner') {
    return NextResponse.json(
      { error: 'Only pharmacy owner accounts can be updated via this endpoint.' },
      { status: 403 },
    );
  }

  const nextPharmacyId = pharmacyId || target.pharmacy_id;
  if (!nextPharmacyId) {
    return NextResponse.json(
      { error: 'A registered pharmacy must be assigned to an owner account.' },
      { status: 400 },
    );
  }

  if (nextPharmacyId !== target.pharmacy_id) {
    const { data: conflictingOwner } = await auth.admin
      .from('profiles')
      .select('id')
      .eq('role', 'pharmacy_owner')
      .eq('pharmacy_id', nextPharmacyId)
      .neq('id', id)
      .maybeSingle();

    if (conflictingOwner) {
      return NextResponse.json(
        { error: 'The selected pharmacy already has another owner account assigned.' },
        { status: 409 },
      );
    }
  }

  let previousEmail: string | undefined;
  if (email) {
    const { data: existingAuthUser } = await auth.admin.auth.admin.getUserById(id);
    previousEmail = existingAuthUser?.user?.email ?? undefined;
    if (previousEmail?.toLowerCase() !== email) {
      const { error: authUpdateErr } = await auth.admin.auth.admin.updateUserById(id, {
        email,
        email_confirm: true,
      });
      if (authUpdateErr) {
        console.error('[owner-update] auth email update failed:', authUpdateErr.message);
        return NextResponse.json({ error: 'Unable to update owner email address.' }, { status: 400 });
      }
    }
  }

  const { data: updated, error: updateError } = await auth.admin
    .from('profiles')
    .update({
      full_name: fullName,
      pharmacy_id: nextPharmacyId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('id, full_name, role, pharmacy_id, updated_at')
    .single();

  if (updateError) {
    console.error('[owner-update] profile update failed:', updateError.message);
    return NextResponse.json({ error: 'Unable to update owner account.' }, { status: 400 });
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: nextPharmacyId,
    actorId: auth.user.id,
    action: 'owner.updated',
    entityType: 'profile',
    entityId: id,
    details: {
      previousName: target.full_name,
      newName: fullName,
      previousEmail: previousEmail ?? null,
      newEmail: email ?? previousEmail ?? null,
      previousPharmacyId: target.pharmacy_id,
      newPharmacyId: nextPharmacyId,
    },
  });

  return NextResponse.json({ owner: updated, email: email ?? previousEmail ?? null });
}

export async function DELETE(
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

  // Never allow deleting the currently logged-in Super Admin account.
  if (id === auth.user.id) {
    return NextResponse.json(
      { error: 'You cannot delete the currently logged-in Super Admin account.' },
      { status: 400 },
    );
  }

  const { data: target, error: fetchError } = await auth.admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', id)
    .single<TargetProfile>();

  if (fetchError || !target) {
    return NextResponse.json({ error: 'Owner account not found.' }, { status: 404 });
  }

  if (target.role === 'super_admin') {
    return NextResponse.json(
      { error: 'Super Admin accounts cannot be deleted from Owners & Accounts.' },
      { status: 403 },
    );
  }

  const { data: authUserData } = await auth.admin.auth.admin.getUserById(id);
  const ownerEmail = authUserData?.user?.email ?? null;

  let pharmacyName: string | null = null;
  let pharmacySlug: string | null = null;
  if (target.pharmacy_id) {
    const { data: pharmacy } = await auth.admin
      .from('pharmacies')
      .select('name, slug')
      .eq('id', target.pharmacy_id)
      .maybeSingle<{ name: string; slug: string }>();
    pharmacyName = pharmacy?.name ?? null;
    pharmacySlug = pharmacy?.slug ?? null;
  }

  // Delete the Supabase Auth user first via the server-side Admin API.
  // Associated pharmacies and pharmacy-owned records are NEVER deleted.
  const { error: deleteAuthError } = await auth.admin.auth.admin.deleteUser(id);
  if (deleteAuthError) {
    console.error('[owner-delete] auth delete failed:', deleteAuthError.message);
    return NextResponse.json(
      { error: 'Unable to delete owner auth account right now.' },
      { status: 500 },
    );
  }

  // Clean up the profiles row if FK cascade did not remove it automatically.
  await auth.admin.from('profiles').delete().eq('id', id);

  await writeServerAuditLog(auth.admin, {
    pharmacyId: target.pharmacy_id,
    actorId: auth.user.id,
    action: 'owner.deleted',
    entityType: 'profile',
    entityId: id,
    details: {
      deletedOwnerName: target.full_name,
      deletedOwnerEmail: ownerEmail,
      assignedPharmacyId: target.pharmacy_id,
      assignedPharmacyName: pharmacyName,
      assignedPharmacySlug: pharmacySlug,
      pharmacyPreserved: true,
    },
  });

  return NextResponse.json({
    deleted: true,
    ownerId: id,
    preservedPharmacyId: target.pharmacy_id,
  });
}
