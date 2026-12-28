import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

/**
 * Pharmacy activation / deactivation ONLY.
 * Pharmacies are intentionally NEVER deleted; all medicines, licences, pharmacists,
 * settings, and stock history are retained.
 */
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
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  let body: { status?: string };
  try {
    body = (await request.json()) as { status?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (body.status !== 'active' && body.status !== 'inactive') {
    return NextResponse.json(
      { error: 'Status must be "active" or "inactive".' },
      { status: 400 },
    );
  }

  const nextStatus = body.status;
  const nextIsActive = nextStatus === 'active';

  const { data: pharmacy, error: fetchError } = await auth.admin
    .from('pharmacies')
    .select('id, name, slug, status')
    .eq('id', id)
    .maybeSingle<{
      id: string;
      name: string;
      slug: string;
      status: string;
    }>();

  if (fetchError) {
    console.error('[pharmacy-status] lookup failed:', fetchError.code, fetchError.message);
    return NextResponse.json({ error: 'Unable to load pharmacy record.' }, { status: 500 });
  }
  if (!pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const { data: updated, error: updateError } = await auth.admin
    .from('pharmacies')
    .update({
      status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('id, name, slug, status, updated_at')
    .single();

  if (updateError) {
    console.error('[pharmacy-status] update failed:', updateError.message);
    return NextResponse.json({ error: 'Unable to update pharmacy status.' }, { status: 400 });
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: id,
    actorId: auth.user.id,
    action: nextIsActive ? 'pharmacy.reactivated' : 'pharmacy.deactivated',
    entityType: 'pharmacy',
    entityId: id,
    details: {
      pharmacyName: pharmacy.name,
      pharmacySlug: pharmacy.slug,
      previousStatus: pharmacy.status,
      newStatus: nextStatus,
      recordsRetained: true,
    },
  });

  return NextResponse.json({ pharmacy: updated });
}
