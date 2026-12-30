import { NextRequest, NextResponse } from 'next/server';
import {
  MAX_IMPORT_ROWS,
  NormalizedImportData,
  buildMedicineDuplicateKey,
} from '@/lib/inventory-import';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';

type DuplicateStrategy = 'skip' | 'update' | 'create_separate';

function toDbStockStatus(
  quantity: number,
  minimumStock: number,
): 'Available' | 'Limited Stock' | 'Out of Stock' {
  if (quantity <= 0) return 'Out of Stock';
  if (quantity <= minimumStock) return 'Limited Stock';
  return 'Available';
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Server-side commit endpoint for validated pharmacy inventory imports.
 * - Reads authoritative `pharmacy_type` from `public.pharmacies`.
 * - Re-validates every row server-side (never trusts client validation alone).
 * - Requires explicit `publishImportedMedicines` boolean (Yes/No choice on upload):
 *     true  -> newly inserted medicines get `is_published = true`
 *     false -> newly inserted medicines get `is_published = false`
 * - Preserves existing `is_published` values when updating existing medicines.
 * - Never modifies pharmacy-level stock publication (`stock_publications` is untouched).
 * - Never logs raw uploaded file contents.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  let body: {
    pharmacyId?: string;
    duplicateStrategy?: DuplicateStrategy;
    publishImportedMedicines?: boolean;
    fileName?: string;
    rows?: Array<{
      rowNumber: number;
      data: Partial<NormalizedImportData>;
    }>;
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

  const rate = checkRateLimit(`inventory-import-commit:${auth.user.id}`, 10, 5 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many import commits. Please wait before trying again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const duplicateStrategy: DuplicateStrategy =
    body.duplicateStrategy === 'update' || body.duplicateStrategy === 'create_separate'
      ? body.duplicateStrategy
      : 'skip';
  if (typeof body.publishImportedMedicines !== 'boolean') {
    return NextResponse.json(
      { error: 'Please choose whether to make imported medicines publicly visible (Yes or No).' },
      { status: 400 },
    );
  }
  const publishImportedMedicines = body.publishImportedMedicines;
  const rows = Array.isArray(body.rows) ? body.rows : [];

  if (rows.length === 0) {
    return NextResponse.json({ error: 'No rows submitted for import.' }, { status: 400 });
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_IMPORT_ROWS} rows per import.` },
      { status: 400 },
    );
  }

  const [{ data: pharmacy, error: phErr }, { data: existingMeds, error: medErr }] =
    await Promise.all([
      auth.admin
        .from('pharmacies')
        .select('id, name, pharmacy_type')
        .eq('id', pharmacyId)
        .maybeSingle<{ id: string; name: string; pharmacy_type: 'retail' | 'hospital' }>(),
      auth.admin
        .from('medicines')
        .select('id, name, batch_number, is_published')
        .eq('pharmacy_id', pharmacyId),
    ]);

  if (phErr || !pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }
  if (medErr) {
    console.error('[inventory import commit] existing lookup failed:', medErr.code, medErr.message);
    return NextResponse.json({ error: 'Unable to load existing inventory.' }, { status: 500 });
  }

  const pharmacyType: 'retail' | 'hospital' =
    pharmacy.pharmacy_type === 'hospital' ? 'hospital' : 'retail';

  const existingByNameBatch = new Map<string, { id: string; name: string; is_published: boolean }>();
  const existingByNameOnly = new Map<string, { id: string; name: string; is_published: boolean }>();
  for (const m of (existingMeds ?? []) as Array<{
    id: string;
    name: string;
    batch_number: string | null;
    is_published: boolean | null;
  }>) {
    const rec = { id: m.id, name: m.name, is_published: Boolean(m.is_published) };
    existingByNameBatch.set(buildMedicineDuplicateKey(m.name, m.batch_number), rec);
    const nameKey = m.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!existingByNameOnly.has(nameKey)) existingByNameOnly.set(nameKey, rec);
  }

  const now = new Date().toISOString();
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let publishedCount = 0;
  let unpublishedCount = 0;
  const failed: Array<{ rowNumber: number; name: string; reason: string }> = [];

  for (const item of rows) {
    const rowNumber = Number(item?.rowNumber) || 0;
    const d = item?.data ?? {};
    const name = typeof d.name === 'string' ? d.name.trim() : '';
    const stock = Number(d.stock);
    const unit = typeof d.unit === 'string' && d.unit.trim() ? d.unit.trim() : 'Units';
    const manufacturer = typeof d.manufacturer === 'string' ? d.manufacturer.trim() || null : null;
    const brandName = typeof d.brand === 'string' ? d.brand.trim() || null : null;
    const genericName = typeof d.genericName === 'string' ? d.genericName.trim() || null : null;
    const batchNumber = typeof d.batchNumber === 'string' ? d.batchNumber.trim() || null : null;
    const category = typeof d.category === 'string' && d.category.trim() ? d.category.trim() : 'General';
    const minimumStock =
      d.lowStockThreshold !== undefined && Number.isFinite(Number(d.lowStockThreshold)) && Number(d.lowStockThreshold) >= 0
        ? Math.floor(Number(d.lowStockThreshold))
        : 5;
    const expiryDate =
      typeof d.expiryDate === 'string' && ISO_DATE_RE.test(d.expiryDate.trim())
        ? d.expiryDate.trim()
        : null;
    const mrp =
      d.mrp !== undefined && d.mrp !== null && Number.isFinite(Number(d.mrp)) && Number(d.mrp) >= 0
        ? Math.round(Number(d.mrp) * 100) / 100
        : undefined;

    if (!name) {
      failed.push({ rowNumber, name: '(empty)', reason: 'Medicine name is required.' });
      continue;
    }
    if (!Number.isFinite(stock) || stock < 0) {
      failed.push({ rowNumber, name, reason: 'Quantity must be a number >= 0.' });
      continue;
    }

    let ptr: number | undefined;
    let ptc: number | undefined;
    if (pharmacyType === 'hospital') {
      const ptrNum = Number(d.ptr);
      const ptcNum = Number(d.ptc);
      if (!manufacturer || !brandName || !genericName) {
        failed.push({
          rowNumber,
          name,
          reason: 'Hospital Pharmacy requires manufacturer, brand, and generic name.',
        });
        continue;
      }
      if (!Number.isFinite(ptrNum) || ptrNum <= 0 || !Number.isFinite(ptcNum) || ptcNum <= 0) {
        failed.push({
          rowNumber,
          name,
          reason: 'Hospital Pharmacy requires positive PTR and PTC values.',
        });
        continue;
      }
      ptr = Math.round(ptrNum * 100) / 100;
      ptc = Math.round(ptcNum * 100) / 100;
    }

    const quantity = Math.floor(stock);
    const dupKey = buildMedicineDuplicateKey(name, batchNumber);
    const nameKey = name.toLowerCase().replace(/\s+/g, ' ');
    const match =
      existingByNameBatch.get(dupKey) ?? (!batchNumber ? existingByNameOnly.get(nameKey) : undefined);

    if (match) {
      if (duplicateStrategy === 'skip') {
        skippedCount += 1;
        continue;
      }

      if (duplicateStrategy === 'update') {
        // Preserve existing identity, existing publication status, and existing non-null fields
        // when the incoming row leaves optional fields blank.
        const updates: Record<string, unknown> = {
          quantity,
          stock_unit: unit,
          minimum_stock: minimumStock,
          status: toDbStockStatus(quantity, minimumStock),
          last_updated_at: now,
          updated_at: now,
        };
        if (manufacturer) updates.manufacturer = manufacturer;
        if (brandName) updates.brand_name = brandName;
        if (genericName) updates.generic_name = genericName;
        if (batchNumber) updates.batch_number = batchNumber;
        if (category) updates.category = category;
        if (expiryDate) updates.expiry_date = expiryDate;
        if (mrp !== undefined) updates.mrp = mrp;
        if (pharmacyType === 'hospital') {
          updates.ptr = ptr;
          updates.ptc = ptc;
        }

        const { error: updErr } = await auth.admin
          .from('medicines')
          .update(updates)
          .eq('id', match.id)
          .eq('pharmacy_id', pharmacyId);

        if (updErr) {
          failed.push({ rowNumber, name, reason: 'Database update failed.' });
        } else {
          updatedCount += 1;
        }
        continue;
      }
      // duplicateStrategy === 'create_separate' falls through to INSERT.
    }

    // Explicitly controlled by the import Yes/No selection ("Make imported medicines publicly visible?").
    // Existing medicines updated above keep their existing `is_published` value.
    const insertPayload: Record<string, unknown> = {
      pharmacy_id: pharmacyId,
      name,
      generic_name: genericName,
      brand_name: brandName,
      manufacturer,
      batch_number: batchNumber,
      category,
      quantity,
      stock_unit: unit,
      minimum_stock: minimumStock,
      status: toDbStockStatus(quantity, minimumStock),
      expiry_date: expiryDate,
      is_published: publishImportedMedicines,
      last_updated_at: now,
      updated_at: now,
    };
    if (mrp !== undefined) insertPayload.mrp = mrp;
    if (pharmacyType === 'hospital') {
      insertPayload.ptr = ptr;
      insertPayload.ptc = ptc;
    }

    const { data: inserted, error: insErr } = await auth.admin
      .from('medicines')
      .insert(insertPayload)
      .select('id, name, is_published')
      .single<{ id: string; name: string; is_published: boolean | null }>();

    if (insErr || !inserted) {
      failed.push({ rowNumber, name, reason: 'Database insert failed.' });
    } else {
      createdCount += 1;
      if (inserted.is_published) publishedCount += 1;
      else unpublishedCount += 1;
      existingByNameBatch.set(dupKey, {
        id: inserted.id,
        name: inserted.name,
        is_published: Boolean(inserted.is_published),
      });
    }
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId,
    actorId: auth.user.id,
    module: 'inventory',
    action: 'inventory.bulk_imported',
    entityType: 'medicine',
    entityId: pharmacyId,
    summary: `Imported inventory for "${pharmacy.name}": ${createdCount} created (${publishedCount} published, ${unpublishedCount} unpublished), ${updatedCount} updated (publication status preserved), ${skippedCount} skipped, ${failed.length} failed.`,
    afterData: {
      pharmacyType,
      duplicateStrategy,
      publishImportedMedicines,
      fileName: typeof body.fileName === 'string' ? body.fileName.slice(0, 120) : 'upload',
      createdCount,
      updatedCount,
      skippedCount,
      publishedCount,
      unpublishedCount,
      failedCount: failed.length,
    },
  });

  return NextResponse.json({
    createdCount,
    updatedCount,
    skippedCount,
    publishedCount,
    unpublishedCount,
    totalImported: createdCount + updatedCount,
    failed,
    autoPublishedStock: false,
  });
}
