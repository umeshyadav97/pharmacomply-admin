import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { isValidPharmacistCertificatePath } from '@/lib/supabase/documents';
import { getPharmacyImagePublicUrl } from '@/lib/supabase/storage';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHARMACIST_PHOTO_FILE_RE = /^[a-zA-Z0-9._-]+$/;

function isValidPharmacistPhotoPath(path: string, pharmacyId: string): boolean {
  const prefix = `${pharmacyId}/pharmacists/`;
  if (!path.startsWith(prefix)) return false;
  const filename = path.slice(prefix.length);
  return Boolean(filename) && !filename.includes('/') && !filename.includes('..') && PHARMACIST_PHOTO_FILE_RE.test(filename);
}

function mapRow(row: Record<string, unknown>) {
  const rawDate = row.registration_valid_until;
  const validUntil =
    typeof rawDate === 'string' ? rawDate.slice(0, 10) : '';
  const photoPath =
    typeof row.photo_path === 'string' && row.photo_path.trim()
      ? row.photo_path.trim()
      : null;
  return {
    id: String(row.id),
    pharmacyId: String(row.pharmacy_id),
    fullName: String(row.full_name ?? ''),
    registrationNumber: String(row.registration_number ?? ''),
    qualification: String(row.qualification ?? ''),
    phone: typeof row.phone === 'string' ? row.phone : '',
    email: typeof row.email === 'string' ? row.email : '',
    registrationValidUntil: ISO_DATE_RE.test(validUntil) ? validUntil : '',
    isPrimary: Boolean(row.is_primary),
    status: 'active' as const,
    photo: null,
    document: null,
    photoPath,
    photoUrl: getPharmacyImagePublicUrl(photoPath),
    certificatePath:
      typeof row.certificate_path === 'string' && row.certificate_path.trim()
        ? row.certificate_path.trim()
        : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

/**
 * Update a pharmacist record strictly inside the caller's authorized pharmacy.
 * Target `pharmacy_id` is always read from the database record — never trusted from the client.
 * Preserves existing `photo_path` and untouched fields when not provided in the request.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Server database configuration missing.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Pharmacist ID is required.' }, { status: 400 });
  }

  const adminLookup = createSupabaseAdmin();
  const { data: existing, error: lookupError } = await adminLookup
    .from('pharmacists')
    .select('*')
    .eq('id', id)
    .maybeSingle<Record<string, unknown>>();

  if (lookupError) {
    console.error('[pharmacists PATCH] lookup failed:', lookupError.code, lookupError.message);
    return NextResponse.json({ error: 'Unable to load pharmacist record.' }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Pharmacist record not found.' }, { status: 404 });
  }

  const existingPharmacyId = String(existing.pharmacy_id);
  const auth = await requirePharmacyAccess(existingPharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: {
    fullName?: string;
    registrationNumber?: string;
    qualification?: string;
    phone?: string;
    email?: string;
    registrationValidUntil?: string;
    isPrimary?: boolean;
    photoPath?: string | null;
    certificatePath?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const baseUpdates: Record<string, unknown> = { updated_at: now };
  const contactUpdates: Record<string, unknown> = {};

  if (body.fullName !== undefined) {
    const trimmed = body.fullName.trim();
    if (!trimmed) {
      return NextResponse.json({ error: 'Pharmacist full name is required.' }, { status: 400 });
    }
    baseUpdates.full_name = trimmed;
  }
  if (body.registrationNumber !== undefined) {
    const trimmed = body.registrationNumber.trim();
    if (!trimmed) {
      return NextResponse.json({ error: 'Registration number is required.' }, { status: 400 });
    }
    baseUpdates.registration_number = trimmed;
  }
  if (body.qualification !== undefined) {
    const trimmed = body.qualification.trim();
    if (!trimmed) {
      return NextResponse.json({ error: 'Qualification is required.' }, { status: 400 });
    }
    baseUpdates.qualification = trimmed;
  }
  if (body.phone !== undefined) {
    const trimmed = body.phone.trim();
    if (trimmed && !PHONE_RE.test(trimmed)) {
      return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400 });
    }
    if (trimmed) contactUpdates.phone = trimmed;
  }
  if (body.email !== undefined) {
    const trimmed = body.email.trim().toLowerCase();
    if (trimmed && !EMAIL_RE.test(trimmed)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    }
    if (trimmed) contactUpdates.email = trimmed;
  }
  if (body.registrationValidUntil !== undefined) {
    const trimmed = body.registrationValidUntil.trim();
    if (trimmed && !ISO_DATE_RE.test(trimmed)) {
      return NextResponse.json(
        { error: 'Registration validity date must use YYYY-MM-DD format.' },
        { status: 400 },
      );
    }
    if (trimmed) contactUpdates.registration_valid_until = trimmed;
  }

  if (body.photoPath !== undefined) {
    if (body.photoPath === null || (typeof body.photoPath === 'string' && !body.photoPath.trim())) {
      baseUpdates.photo_path = null;
    } else if (typeof body.photoPath === 'string') {
      const candidate = body.photoPath.trim();
      if (!isValidPharmacistPhotoPath(candidate, existingPharmacyId)) {
        return NextResponse.json(
          { error: 'Invalid pharmacist photo path for this pharmacy.' },
          { status: 400 },
        );
      }
      baseUpdates.photo_path = candidate;
    } else {
      return NextResponse.json({ error: 'Invalid photoPath value.' }, { status: 400 });
    }
  }

  if (body.certificatePath !== undefined) {
    if (
      body.certificatePath === null ||
      (typeof body.certificatePath === 'string' && !body.certificatePath.trim())
    ) {
      contactUpdates.certificate_path = null;
    } else if (typeof body.certificatePath === 'string') {
      const candidate = body.certificatePath.trim();
      if (!isValidPharmacistCertificatePath(candidate, existingPharmacyId, id)) {
        return NextResponse.json(
          { error: 'Invalid registration certificate path for this pharmacist.' },
          { status: 400 },
        );
      }
      contactUpdates.certificate_path = candidate;
    } else {
      return NextResponse.json({ error: 'Invalid certificatePath value.' }, { status: 400 });
    }
  }

  if (typeof body.isPrimary === 'boolean') {
    baseUpdates.is_primary = body.isPrimary;
    if (body.isPrimary) {
      await auth.admin
        .from('pharmacists')
        .update({ is_primary: false, updated_at: now })
        .eq('pharmacy_id', existingPharmacyId)
        .neq('id', id)
        .eq('is_primary', true);
    }
  }

  const { data: updated, error: updateError } = await auth.admin
    .from('pharmacists')
    .update({ ...baseUpdates, ...contactUpdates })
    .eq('id', id)
    .eq('pharmacy_id', existingPharmacyId)
    .select('*')
    .single<Record<string, unknown>>();

  if (updateError || !updated) {
    if (updateError?.code === '42703' || updateError?.code === 'PGRST204') {
      return NextResponse.json(
        {
          error:
            'Database column pharmacists.certificate_path is missing. Run migration 20261231_private_pharmacy_documents.sql first.',
        },
        { status: 503 },
      );
    }
    console.error('[pharmacists PATCH] update failed:', updateError?.code, updateError?.message);
    return NextResponse.json(
      { error: 'Unable to update pharmacist record right now.' },
      { status: 500 },
    );
  }

  const onlyPrimaryChanged =
    Object.keys(baseUpdates).length === 2 &&
    Object.keys(contactUpdates).length === 0 &&
    typeof body.isPrimary === 'boolean' &&
    body.isPrimary;

  await writeServerAuditLog(auth.admin, {
    pharmacyId: existingPharmacyId,
    actorId: auth.user.id,
    module: 'pharmacists',
    action: onlyPrimaryChanged ? 'pharmacist.primary_changed' : 'pharmacist.updated',
    entityType: 'pharmacist',
    entityId: String(updated.id),
    summary: onlyPrimaryChanged
      ? `Set "${String(updated.full_name)}" as primary pharmacist.`
      : `Updated pharmacist "${String(updated.full_name)}" (${String(updated.registration_number ?? '')}).`,
    beforeData: {
      fullName: existing.full_name,
      registrationNumber: existing.registration_number,
      qualification: existing.qualification,
      isPrimary: Boolean(existing.is_primary),
      phone: existing.phone ?? null,
      email: existing.email ?? null,
      registrationValidUntil: existing.registration_valid_until ?? null,
    },
    afterData: {
      fullName: updated.full_name,
      registrationNumber: updated.registration_number,
      qualification: updated.qualification,
      isPrimary: Boolean(updated.is_primary),
      phone: updated.phone ?? null,
      email: updated.email ?? null,
      registrationValidUntil: updated.registration_valid_until ?? null,
    },
  });

  return NextResponse.json({ pharmacist: mapRow(updated) });
}

/**
 * Delete a pharmacist record strictly inside the caller's authorized pharmacy.
 * Target `pharmacy_id` is always read from the database record — never trusted from the client.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Server database configuration missing.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Pharmacist ID is required.' }, { status: 400 });
  }

  const adminLookup = createSupabaseAdmin();
  const { data: existing, error: lookupError } = await adminLookup
    .from('pharmacists')
    .select('id, pharmacy_id, full_name, registration_number, is_primary')
    .eq('id', id)
    .maybeSingle<{
      id: string;
      pharmacy_id: string;
      full_name: string;
      registration_number: string | null;
      is_primary: boolean | null;
    }>();

  if (lookupError) {
    console.error('[pharmacists DELETE] lookup failed:', lookupError.code, lookupError.message);
    return NextResponse.json({ error: 'Unable to load pharmacist record.' }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Pharmacist record not found.' }, { status: 404 });
  }

  const auth = await requirePharmacyAccess(existing.pharmacy_id);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { error: deleteError } = await auth.admin
    .from('pharmacists')
    .delete()
    .eq('id', id)
    .eq('pharmacy_id', existing.pharmacy_id);

  if (deleteError) {
    console.error('[pharmacists DELETE] delete failed:', deleteError.code, deleteError.message);
    return NextResponse.json(
      { error: 'Unable to remove pharmacist record right now.' },
      { status: 500 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: existing.pharmacy_id,
    actorId: auth.user.id,
    module: 'pharmacists',
    action: 'pharmacist.removed',
    entityType: 'pharmacist',
    entityId: id,
    summary: `Removed pharmacist "${existing.full_name}".`,
    beforeData: {
      fullName: existing.full_name,
      registrationNumber: existing.registration_number,
      isPrimary: Boolean(existing.is_primary),
    },
  });

  return NextResponse.json({ deleted: true, id });
}
