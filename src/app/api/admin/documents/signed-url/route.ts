import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  PHARMACY_DOCUMENTS_BUCKET,
  SIGNED_DOCUMENT_TTL_SECONDS,
  getDocumentFilenameFromPath,
  inferDocumentMimeType,
  isValidLicenseDocumentPath,
  isValidPharmacistCertificatePath,
} from '@/lib/supabase/documents';
import { requirePharmacyAccess } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Issues a short-lived (120s) signed URL for private documents stored in `pharmacy-documents`.
 *
 * Security guarantees:
 * - Never trusts a Storage path supplied by the browser; always looks up the authoritative
 *   `pharmacy_id` and document path from `drug_licences` or `pharmacists`.
 * - Enforces same-origin CSRF, authenticated session verification, and role/tenant isolation
 *   via `requirePharmacyAccess(pharmacyId)`.
 * - Responds with `Cache-Control: no-store`.
 * - Never exposes service-role credentials.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Server storage configuration missing.' }, { status: 503 });
  }

  let body: {
    entityType?: 'license' | 'pharmacist';
    entityId?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const entityType =
    body.entityType === 'license' || body.entityType === 'pharmacist'
      ? body.entityType
      : null;
  const entityId = typeof body.entityId === 'string' ? body.entityId.trim() : '';

  if (!entityType || !UUID_RE.test(entityId)) {
    return NextResponse.json(
      { error: 'Valid entityType and entityId are required.' },
      { status: 400 },
    );
  }

  const admin = createSupabaseAdmin();
  let pharmacyId = '';
  let storagePath = '';

  if (entityType === 'license') {
    const { data: lic, error } = await admin
      .from('drug_licences')
      .select('id, pharmacy_id, document_path')
      .eq('id', entityId)
      .maybeSingle<{ id: string; pharmacy_id: string; document_path: string | null }>();

    if (error) {
      console.error('[documents signed-url] license lookup failed:', error.code, error.message);
      return NextResponse.json({ error: 'Unable to load licence record.' }, { status: 500 });
    }
    if (!lic) {
      return NextResponse.json({ error: 'Licence record not found.' }, { status: 404 });
    }
    pharmacyId = lic.pharmacy_id;
    storagePath = typeof lic.document_path === 'string' ? lic.document_path.trim() : '';
  } else {
    const { data: pharm, error } = await admin
      .from('pharmacists')
      .select('id, pharmacy_id, certificate_path')
      .eq('id', entityId)
      .maybeSingle<{ id: string; pharmacy_id: string; certificate_path: string | null }>();

    if (error) {
      if (error.code === '42703' || error.code === 'PGRST204') {
        return NextResponse.json(
          {
            error:
              'Database column pharmacists.certificate_path is missing. Run migration 20261231_private_pharmacy_documents.sql first.',
          },
          { status: 503 },
        );
      }
      console.error('[documents signed-url] pharmacist lookup failed:', error.code, error.message);
      return NextResponse.json({ error: 'Unable to load pharmacist record.' }, { status: 500 });
    }
    if (!pharm) {
      return NextResponse.json({ error: 'Pharmacist record not found.' }, { status: 404 });
    }
    pharmacyId = pharm.pharmacy_id;
    storagePath = typeof pharm.certificate_path === 'string' ? pharm.certificate_path.trim() : '';
  }

  // Strictly enforce session & tenant authorization BEFORE signing any URL.
  const auth = await requirePharmacyAccess(pharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!storagePath) {
    return NextResponse.json({ error: 'No document is attached to this record.' }, { status: 404 });
  }

  const validPath =
    entityType === 'license'
      ? isValidLicenseDocumentPath(storagePath, pharmacyId)
      : isValidPharmacistCertificatePath(storagePath, pharmacyId, entityId);

  if (!validPath) {
    return NextResponse.json(
      { error: 'Stored document path failed tenant validation.' },
      { status: 403 },
    );
  }

  const fileName = getDocumentFilenameFromPath(storagePath);
  const mimeType = inferDocumentMimeType(storagePath);

  const [previewRes, downloadRes] = await Promise.all([
    auth.admin.storage
      .from(PHARMACY_DOCUMENTS_BUCKET)
      .createSignedUrl(storagePath, SIGNED_DOCUMENT_TTL_SECONDS),
    auth.admin.storage
      .from(PHARMACY_DOCUMENTS_BUCKET)
      .createSignedUrl(storagePath, SIGNED_DOCUMENT_TTL_SECONDS, { download: fileName }),
  ]);

  if (previewRes.error || !previewRes.data?.signedUrl) {
    console.error('[documents signed-url] signing failed:', previewRes.error?.message);
    return NextResponse.json(
      { error: 'Unable to generate temporary document preview link.' },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      signedUrl: previewRes.data.signedUrl,
      downloadUrl: downloadRes.data?.signedUrl ?? previewRes.data.signedUrl,
      fileName,
      mimeType,
      expiresIn: SIGNED_DOCUMENT_TTL_SECONDS,
    },
    {
      headers: {
        'Cache-Control': 'no-store, private',
      },
    },
  );
}
