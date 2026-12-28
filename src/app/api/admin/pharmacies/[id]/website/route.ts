import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';
import { validatePharmacySlug } from '@/lib/validation/schemas';

interface PharmacyMetaRow {
  id: string;
  name: string;
  slug: string;
  pharmacy_type: 'retail' | 'hospital';
  requires_hospital_price_disclosure?: boolean | null;
  status: 'active' | 'inactive';
}

interface PharmacySettingsRow {
  pharmacy_id: string;
  is_published?: boolean | null;
  visibility?: 'public' | 'unlisted' | 'private' | null;
  qr_headline?: string | null;
  show_license_info?: boolean | null;
  show_license_badge?: boolean | null;
  show_licence_holder?: boolean | null;
  show_licence_address?: boolean | null;
  show_pharmacist_info?: boolean | null;
  show_medicine_stock?: boolean | null;
  show_stock_status?: boolean | null;
  show_quantities?: boolean | null;
  show_medicine_brand_name?: boolean | null;
  show_medicine_generic_name?: boolean | null;
  show_medicine_manufacturer?: boolean | null;
  show_last_stock_update?: boolean | null;
  show_stock_publication_info?: boolean | null;
  show_ptr?: boolean | null;
  show_ptc?: boolean | null;
  show_mrp?: boolean | null;
  show_mrp_disclosure?: boolean | null;
  show_hospital_price_disclosure?: boolean | null;
  show_public_contact?: boolean | null;
  show_opening_hours?: boolean | null;
  show_map_link?: boolean | null;
  updated_at?: string | null;
}

function mapPharmacyInfoSection(
  slug: string,
  status: 'active' | 'inactive',
  row: PharmacySettingsRow | null,
) {
  if (!row) return null;
  return {
    publicUrlSlug: slug,
    isPublished: row.is_published ?? status === 'active',
    visibility: row.visibility ?? (status === 'active' ? 'public' : 'private'),
    qrHeadline: row.qr_headline ?? '',
    showLicenseInfo: row.show_license_info ?? true,
    showLicenseBadge: row.show_license_badge ?? true,
    showLicenseHolder: row.show_licence_holder ?? false,
    showLicenseAddress: row.show_licence_address ?? false,
    showPharmacistInfo: row.show_pharmacist_info ?? true,
    showPublicContact: row.show_public_contact ?? true,
    showOpeningHours: row.show_opening_hours ?? true,
    showMapLink: row.show_map_link ?? false,
  };
}

function mapStockDisplaySection(row: PharmacySettingsRow | null) {
  if (!row) return null;
  return {
    showMedicineStock: row.show_medicine_stock ?? row.show_stock_status ?? true,
    showQuantities: row.show_quantities ?? false,
    showMedicineBrandName: row.show_medicine_brand_name ?? false,
    showMedicineGenericName: row.show_medicine_generic_name ?? false,
    showMedicineManufacturer: row.show_medicine_manufacturer ?? false,
    showLastStockUpdate: row.show_last_stock_update ?? true,
    showStockPublicationInfo: row.show_stock_publication_info ?? true,
    showPtr: row.show_ptr ?? false,
    showPtc: row.show_ptc ?? false,
    showMrp: row.show_mrp ?? row.show_mrp_disclosure ?? false,
  };
}

function mapFullSettings(
  slug: string,
  status: 'active' | 'inactive',
  row: PharmacySettingsRow | null,
) {
  if (!row) return null;
  return {
    ...mapPharmacyInfoSection(slug, status, row)!,
    ...mapStockDisplaySection(row)!,
    updatedAt: row.updated_at ?? new Date().toISOString(),
  };
}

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

  const [{ data: pharmacy, error: phErr }, { data: settings }, { data: publication }] =
    await Promise.all([
      auth.admin
        .from('pharmacies')
        .select('id, name, slug, pharmacy_type, status')
        .eq('id', id)
        .maybeSingle<PharmacyMetaRow>(),
      auth.admin
        .from('pharmacy_settings')
        .select('*')
        .eq('pharmacy_id', id)
        .maybeSingle<PharmacySettingsRow>(),
      auth.admin
        .from('stock_publications')
        .select('status, frequency, last_published_at, next_due_at')
        .eq('pharmacy_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle<{
          status: 'published' | 'draft' | 'overdue' | 'unpublished';
          frequency: 'weekly' | 'fortnightly' | 'monthly';
          last_published_at: string | null;
          next_due_at: string | null;
        }>(),
    ]);

  if (phErr) {
    console.error('[website GET] pharmacy lookup failed:', phErr.code, phErr.message);
    return NextResponse.json({ error: 'Unable to load pharmacy website settings.' }, { status: 500 });
  }
  if (!pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const requiresHospitalPriceDisclosure =
    pharmacy.pharmacy_type === 'hospital' ||
    Boolean(settings?.show_hospital_price_disclosure);

  return NextResponse.json({
    pharmacyType: pharmacy.pharmacy_type,
    requiresHospitalPriceDisclosure,
    pharmacyInfo: mapPharmacyInfoSection(pharmacy.slug, pharmacy.status, settings ?? null),
    stockDisplay: mapStockDisplaySection(settings ?? null),
    settings: mapFullSettings(pharmacy.slug, pharmacy.status, settings ?? null),
    stockPublication: publication
      ? {
          status: publication.status,
          frequency: publication.frequency,
          lastPublishedAt: publication.last_published_at,
          nextDueAt: publication.next_due_at,
        }
      : null,
  });
}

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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const section = body.section;
  if (section !== 'pharmacy_info' && section !== 'stock_display') {
    return NextResponse.json(
      { error: 'Specify section as "pharmacy_info" or "stock_display".' },
      { status: 400 },
    );
  }

  const [{ data: pharmacy, error: phErr }, { data: existingSettings }] = await Promise.all([
    auth.admin
      .from('pharmacies')
      .select('id, name, slug, pharmacy_type, status')
      .eq('id', id)
      .maybeSingle<PharmacyMetaRow>(),
    auth.admin
      .from('pharmacy_settings')
      .select('*')
      .eq('pharmacy_id', id)
      .maybeSingle<PharmacySettingsRow>(),
  ]);

  if (phErr) {
    console.error('[website PATCH] pharmacy lookup failed:', phErr.code, phErr.message);
    return NextResponse.json({ error: 'Unable to load pharmacy record.' }, { status: 500 });
  }
  if (!pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const isHospitalEligible =
    pharmacy.pharmacy_type === 'hospital' ||
    Boolean(existingSettings?.show_hospital_price_disclosure);

  const now = new Date().toISOString();
  let nextSlug = pharmacy.slug;
  const patchColumns: Record<string, unknown> = { updated_at: now };

  if (section === 'pharmacy_info') {
    if (typeof body.publicUrlSlug === 'string' && body.publicUrlSlug.trim() !== pharmacy.slug) {
      if (auth.profile.role !== 'super_admin') {
        return NextResponse.json(
          { error: 'Only Super Admin can change the assigned public slug.' },
          { status: 403 },
        );
      }
      const candidateSlug = body.publicUrlSlug.trim().toLowerCase();
      const slugErr = validatePharmacySlug(candidateSlug);
      if (slugErr) {
        return NextResponse.json({ error: slugErr }, { status: 400 });
      }
      const { data: duplicate } = await auth.admin
        .from('pharmacies')
        .select('id')
        .eq('slug', candidateSlug)
        .neq('id', id)
        .maybeSingle();
      if (duplicate) {
        return NextResponse.json(
          { error: 'This slug is already in use. Please choose a different slug.' },
          { status: 409 },
        );
      }
      nextSlug = candidateSlug;
      const { error: slugUpdateErr } = await auth.admin
        .from('pharmacies')
        .update({ slug: nextSlug, updated_at: now })
        .eq('id', id);
      if (slugUpdateErr) {
        console.error('[website] slug update failed:', slugUpdateErr.message);
        return NextResponse.json({ error: 'Unable to update public URL slug.' }, { status: 400 });
      }
    }

    // Strictly update ONLY pharmacy information columns — never touch stock display columns.
    if (typeof body.isPublished === 'boolean') patchColumns.is_published = body.isPublished;
    if (
      body.visibility === 'public' ||
      body.visibility === 'unlisted' ||
      body.visibility === 'private'
    ) {
      patchColumns.visibility = body.visibility;
    }
    if (typeof body.qrHeadline === 'string') patchColumns.qr_headline = body.qrHeadline.trim();
    if (typeof body.showLicenseInfo === 'boolean') {
      patchColumns.show_license_info = body.showLicenseInfo;
    }
    if (typeof body.showLicenseBadge === 'boolean') {
      patchColumns.show_license_badge = body.showLicenseBadge;
    }
    if (typeof body.showLicenseHolder === 'boolean') {
      patchColumns.show_licence_holder = body.showLicenseHolder;
    }
    if (typeof body.showLicenseAddress === 'boolean') {
      patchColumns.show_licence_address = body.showLicenseAddress;
    }
    if (typeof body.showPharmacistInfo === 'boolean') {
      patchColumns.show_pharmacist_info = body.showPharmacistInfo;
    }
    if (typeof body.showPublicContact === 'boolean') {
      patchColumns.show_public_contact = body.showPublicContact;
    }
    if (typeof body.showOpeningHours === 'boolean') {
      patchColumns.show_opening_hours = body.showOpeningHours;
    }
    if (typeof body.showMapLink === 'boolean') patchColumns.show_map_link = body.showMapLink;
  } else {
    // Strictly update ONLY medicine stock display columns — never touch pharmacy info columns.
    if (typeof body.showMedicineStock === 'boolean') {
      patchColumns.show_medicine_stock = body.showMedicineStock;
    }
    if (typeof body.showQuantities === 'boolean') {
      patchColumns.show_quantities = body.showQuantities;
    }
    if (typeof body.showMedicineBrandName === 'boolean') {
      patchColumns.show_medicine_brand_name = body.showMedicineBrandName;
    }
    if (typeof body.showMedicineGenericName === 'boolean') {
      patchColumns.show_medicine_generic_name = body.showMedicineGenericName;
    }
    if (typeof body.showMedicineManufacturer === 'boolean') {
      patchColumns.show_medicine_manufacturer = body.showMedicineManufacturer;
    }
    if (typeof body.showLastStockUpdate === 'boolean') {
      patchColumns.show_last_stock_update = body.showLastStockUpdate;
    }
    if (typeof body.showStockPublicationInfo === 'boolean') {
      patchColumns.show_stock_publication_info = body.showStockPublicationInfo;
    }
    // Server-side guard: hospital pricing toggles stay strictly false for retail pharmacies.
    if (isHospitalEligible) {
      if (typeof body.showPtr === 'boolean') patchColumns.show_ptr = body.showPtr;
      if (typeof body.showPtc === 'boolean') patchColumns.show_ptc = body.showPtc;
      if (typeof body.showMrp === 'boolean') patchColumns.show_mrp = body.showMrp;
    } else {
      patchColumns.show_ptr = false;
      patchColumns.show_ptc = false;
      patchColumns.show_mrp = false;
    }
  }

  // Ensure a row exists without overwriting existing columns from the other section.
  const { data: existingRow } = await auth.admin
    .from('pharmacy_settings')
    .select('pharmacy_id')
    .eq('pharmacy_id', id)
    .maybeSingle();

  let saved: PharmacySettingsRow | null = null;
  let saveErr: { message: string } | null = null;

  if (existingRow) {
    const result = await auth.admin
      .from('pharmacy_settings')
      .update(patchColumns)
      .eq('pharmacy_id', id)
      .select('*')
      .single<PharmacySettingsRow>();
    saved = result.data;
    saveErr = result.error;
  } else {
    const result = await auth.admin
      .from('pharmacy_settings')
      .insert({ pharmacy_id: id, ...patchColumns })
      .select('*')
      .single<PharmacySettingsRow>();
    saved = result.data;
    saveErr = result.error;
  }

  if (saveErr || !saved) {
    if (saveErr) console.error('[website] save failed:', saveErr.message);
    return NextResponse.json(
      { error: 'Unable to save settings.' },
      { status: 400 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: id,
    actorId: auth.user.id,
    action:
      section === 'pharmacy_info'
        ? 'website.pharmacy_info_updated'
        : 'website.stock_display_updated',
    entityType: 'pharmacy_settings',
    entityId: id,
    details: {
      section,
      slug: nextSlug,
      isHospitalEligible,
      updatedFields: Object.keys(patchColumns).filter((k) => k !== 'updated_at'),
    },
  });

  if (section === 'pharmacy_info') {
    return NextResponse.json({
      section,
      pharmacyInfo: mapPharmacyInfoSection(nextSlug, pharmacy.status, saved),
    });
  }

  return NextResponse.json({
    section,
    stockDisplay: mapStockDisplaySection(saved),
  });
}
