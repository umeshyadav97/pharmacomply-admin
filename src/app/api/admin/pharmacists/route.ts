import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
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
 * Create a pharmacist record for a pharmacy.
 * Enforces server-side session auth, CSRF protection, role/tenant isolation via
 * `requirePharmacyAccess(pharmacyId)`, explicit column allow-listing, and
 * canonical `public.audit_logs` recording.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  let body: {
    pharmacyId?: string;
    fullName?: string;
    registrationNumber?: string;
    qualification?: string;
    phone?: string;
    email?: string;
    registrationValidUntil?: string;
    isPrimary?: boolean;
    photoPath?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const pharmacyId = typeof body.pharmacyId === 'string' ? body.pharmacyId.trim() : '';
  if (!pharmacyId) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(pharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rate = checkRateLimit(`pharmacist-create:${auth.user.id}`, 20, 5 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const registrationNumber =
    typeof body.registrationNumber === 'string' ? body.registrationNumber.trim() : '';
  const qualification =
    typeof body.qualification === 'string' ? body.qualification.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const registrationValidUntil =
    typeof body.registrationValidUntil === 'string' ? body.registrationValidUntil.trim() : '';
  const isPrimary = Boolean(body.isPrimary);

  let photoPath: string | null = null;
  if (typeof body.photoPath === 'string' && body.photoPath.trim()) {
    const candidate = body.photoPath.trim();
    if (!isValidPharmacistPhotoPath(candidate, pharmacyId)) {
      return NextResponse.json(
        { error: 'Invalid pharmacist photo path for this pharmacy.' },
        { status: 400 },
      );
    }
    photoPath = candidate;
  }

  if (!fullName) {
    return NextResponse.json({ error: 'Pharmacist full name is required.' }, { status: 400 });
  }
  if (!registrationNumber) {
    return NextResponse.json({ error: 'Registration number is required.' }, { status: 400 });
  }
  if (!qualification) {
    return NextResponse.json({ error: 'Qualification is required.' }, { status: 400 });
  }
  if (phone && !PHONE_RE.test(phone)) {
    return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400 });
  }
  if (email && !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  if (registrationValidUntil && !ISO_DATE_RE.test(registrationValidUntil)) {
    return NextResponse.json(
      { error: 'Registration validity date must use YYYY-MM-DD format.' },
      { status: 400 },
    );
  }

  const { data: pharmacy } = await auth.admin
    .from('pharmacies')
    .select('id, name')
    .eq('id', pharmacyId)
    .maybeSingle<{ id: string; name: string }>();
  if (!pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const now = new Date().toISOString();

  if (isPrimary) {
    await auth.admin
      .from('pharmacists')
      .update({ is_primary: false, updated_at: now })
      .eq('pharmacy_id', pharmacyId)
      .eq('is_primary', true);
  }

  const { data: created, error: insertError } = await auth.admin
    .from('pharmacists')
    .insert({
      pharmacy_id: pharmacyId,
      full_name: fullName,
      registration_number: registrationNumber,
      qualification,
      phone: phone || null,
      email: email || null,
      registration_valid_until: registrationValidUntil || null,
      is_primary: isPrimary,
      is_public: true,
      photo_path: photoPath,
      updated_at: now,
    })
    .select('*')
    .single<Record<string, unknown>>();

  if (insertError || !created) {
    console.error('[pharmacists POST] insert failed:', insertError?.code, insertError?.message);
    return NextResponse.json(
      { error: 'Unable to add pharmacist record right now.' },
      { status: 500 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId,
    actorId: auth.user.id,
    module: 'pharmacists',
    action: 'pharmacist.created',
    entityType: 'pharmacist',
    entityId: String(created.id),
    summary: `Added pharmacist "${String(created.full_name)}" (${String(created.registration_number ?? '')}).`,
    afterData: {
      fullName: created.full_name,
      registrationNumber: created.registration_number,
      qualification: created.qualification,
      phone: created.phone ?? null,
      email: created.email ?? null,
      registrationValidUntil: created.registration_valid_until ?? null,
      isPrimary: Boolean(created.is_primary),
    },
  });

  return NextResponse.json({ pharmacist: mapRow(created) }, { status: 201 });
}
