import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';

interface PharmacyContactPrefsRow {
  id: string;
  name?: string | null;
  show_public_phone?: boolean | null;
  show_public_email?: boolean | null;
  updated_at?: string | null;
}

/**
 * Reads pharmacy-scoped public contact visibility preferences (`show_public_phone`,
 * `show_public_email`) from `public.pharmacies`.
 * Enforces session verification and strict tenant authorization via `requirePharmacyAccess(id)`.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(id);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data, error } = await auth.admin
    .from('pharmacies')
    .select('id, show_public_phone, show_public_email, updated_at')
    .eq('id', id)
    .maybeSingle<PharmacyContactPrefsRow>();

  if (error) {
    console.error('[preferences GET] failed:', error.code, error.message);
    return NextResponse.json({ error: 'Unable to load pharmacy preferences.' }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  return NextResponse.json({
    pharmacyId: id,
    publicContactPhoneVisible:
      typeof data.show_public_phone === 'boolean' ? data.show_public_phone : true,
    publicContactEmailVisible:
      typeof data.show_public_email === 'boolean' ? data.show_public_email : true,
    updatedAt: data.updated_at ?? new Date().toISOString(),
  });
}

/**
 * Updates independent `show_public_phone` and `show_public_email` flags directly on
 * `public.pharmacies` strictly for the authorized pharmacy.
 * Also keeps `public.pharmacy_settings.show_public_contact` synchronized (`phone || email`)
 * as a best-effort compatibility update so combined-toggle readers stay aligned.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(id);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: {
    publicContactPhoneVisible?: boolean;
    publicContactEmailVisible?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (
    typeof body.publicContactPhoneVisible !== 'boolean' ||
    typeof body.publicContactEmailVisible !== 'boolean'
  ) {
    return NextResponse.json(
      { error: 'publicContactPhoneVisible and publicContactEmailVisible must be booleans.' },
      { status: 400 },
    );
  }

  const { data: existing, error: lookupError } = await auth.admin
    .from('pharmacies')
    .select('id, name, show_public_phone, show_public_email')
    .eq('id', id)
    .maybeSingle<PharmacyContactPrefsRow>();

  if (lookupError) {
    console.error('[preferences PATCH] lookup failed:', lookupError.code, lookupError.message);
    return NextResponse.json({ error: 'Unable to load pharmacy record.' }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const nextPhone = body.publicContactPhoneVisible;
  const nextEmail = body.publicContactEmailVisible;
  const now = new Date().toISOString();

  const { data: saved, error: saveError } = await auth.admin
    .from('pharmacies')
    .update({
      show_public_phone: nextPhone,
      show_public_email: nextEmail,
      updated_at: now,
    })
    .eq('id', id)
    .select('id, show_public_phone, show_public_email, updated_at')
    .single<PharmacyContactPrefsRow>();

  if (saveError || !saved) {
    console.error('[preferences PATCH] update failed:', saveError?.code, saveError?.message);
    return NextResponse.json(
      { error: 'Unable to save public contact visibility preferences.' },
      { status: 500 },
    );
  }

  // Keep existing `pharmacy_settings.show_public_contact` aligned if a settings row exists.
  await auth.admin
    .from('pharmacy_settings')
    .update({
      show_public_contact: nextPhone || nextEmail,
      updated_at: now,
    })
    .eq('pharmacy_id', id);

  await writeServerAuditLog(auth.admin, {
    pharmacyId: id,
    actorId: auth.user.id,
    module: 'settings',
    action: 'settings.contact_visibility_updated',
    entityType: 'pharmacy',
    entityId: id,
    summary: `Updated public contact visibility for "${existing.name ?? id}" (phone: ${nextPhone ? 'visible' : 'hidden'}, email: ${nextEmail ? 'visible' : 'hidden'}).`,
    beforeData: {
      showPublicPhone:
        typeof existing.show_public_phone === 'boolean' ? existing.show_public_phone : true,
      showPublicEmail:
        typeof existing.show_public_email === 'boolean' ? existing.show_public_email : true,
    },
    afterData: {
      showPublicPhone: nextPhone,
      showPublicEmail: nextEmail,
    },
  });

  return NextResponse.json({
    pharmacyId: id,
    publicContactPhoneVisible: Boolean(saved.show_public_phone),
    publicContactEmailVisible: Boolean(saved.show_public_email),
    updatedAt: saved.updated_at ?? now,
  });
}
