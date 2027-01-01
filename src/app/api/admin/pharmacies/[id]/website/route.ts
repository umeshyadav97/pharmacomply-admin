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
  public_base_url?: string | null;
  subdomain?: string | null;
  custom_domain?: string | null;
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
    publicBaseUrl: row.public_base_url ?? null,
    subdomain: row.subdomain ?? null,
    customDomain: row.custom_domain ?? null,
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
        .select('is_published, last_published_at, publish_source_note')
        .eq('pharmacy_id', id)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle<{
          is_published: boolean;
          last_published_at: string | null;
          publish_source_note: string | null;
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
          status: publication.is_published ? 'published' : 'unpublished',
          frequency: 'weekly',
          lastPublishedAt: publication.last_published_at,
          nextDueAt: null,
          publishSourceNote: publication.publish_source_note,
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
  if (
    section !== 'pharmacy_info' &&
    section !== 'stock_display' &&
    section !== 'classification'
  ) {
    return NextResponse.json(
      { error: 'Specify section as "pharmacy_info", "stock_display", or "classification".' },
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

  // Independent Super Admin section: update ONLY `public.pharmacies.pharmacy_type`.
  if (section === 'classification') {
    if (auth.profile.role !== 'super_admin') {
      return NextResponse.json(
        { error: 'Forbidden: only Super Admin can change pharmacy classification.' },
        { status: 403 },
      );
    }

    const nextType = body.pharmacyType;
    if (nextType !== 'retail' && nextType !== 'hospital') {
      return NextResponse.json(
        { error: 'Pharmacy type must be "retail" or "hospital".' },
        { status: 400 },
      );
    }

    const nowTs = new Date().toISOString();
    const previousType = pharmacy.pharmacy_type === 'hospital' ? 'hospital' : 'retail';

    const { data: updatedPharmacy, error: typeUpdateErr } = await auth.admin
      .from('pharmacies')
      .update({
        pharmacy_type: nextType,
        updated_at: nowTs,
      })
      .eq('id', id)
      .select('id, name, slug, pharmacy_type, status')
      .single<PharmacyMetaRow>();

    if (typeUpdateErr || !updatedPharmacy) {
      console.error('[website PATCH] classification update failed:', {
        code: typeUpdateErr?.code,
        message: typeUpdateErr?.message,
        pharmacyId: id,
      });
      return NextResponse.json(
        { error: 'Unable to update pharmacy classification right now.' },
        { status: 500 },
      );
    }

    let missingHospitalFieldsCount = 0;
    let totalMedicines = 0;
    if (nextType === 'hospital') {
      const { data: meds } = await auth.admin
        .from('medicines')
        .select('id, manufacturer, brand_name, generic_name, ptr, ptc')
        .eq('pharmacy_id', id);
      const medRows = (meds ?? []) as Array<{
        manufacturer: string | null;
        brand_name: string | null;
        generic_name: string | null;
        ptr: number | string | null;
        ptc: number | string | null;
      }>;
      totalMedicines = medRows.length;
      for (const m of medRows) {
        const ptrNum = m.ptr !== null && m.ptr !== undefined ? Number(m.ptr) : NaN;
        const ptcNum = m.ptc !== null && m.ptc !== undefined ? Number(m.ptc) : NaN;
        const incomplete =
          !m.manufacturer?.trim() ||
          !m.brand_name?.trim() ||
          !m.generic_name?.trim() ||
          !Number.isFinite(ptrNum) ||
          ptrNum <= 0 ||
          !Number.isFinite(ptcNum) ||
          ptcNum <= 0;
        if (incomplete) missingHospitalFieldsCount += 1;
      }
    }

    await writeServerAuditLog(auth.admin, {
      pharmacyId: id,
      actorId: auth.user.id,
      module: 'website',
      action: 'pharmacy.classification_updated',
      entityType: 'pharmacy',
      entityId: id,
      summary: `Changed pharmacy classification for "${pharmacy.name}" from ${previousType} to ${nextType}.`,
      beforeData: { pharmacyType: previousType },
      afterData: { pharmacyType: nextType },
    });

    return NextResponse.json({
      section: 'classification',
      pharmacyType: updatedPharmacy.pharmacy_type,
      requiresHospitalPriceDisclosure: updatedPharmacy.pharmacy_type === 'hospital',
      missingHospitalFieldsCount,
      totalMedicines,
    });
  }

  const isHospitalEligible =
    pharmacy.pharmacy_type === 'hospital' ||
    Boolean(existingSettings?.show_hospital_price_disclosure);

  const now = new Date().toISOString();
  let nextSlug = pharmacy.slug;
  let pendingSlugChange = false;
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
      const { data: duplicate, error: dupErr } = await auth.admin
        .from('pharmacies')
        .select('id')
        .eq('slug', candidateSlug)
        .neq('id', id)
        .maybeSingle();
      if (dupErr) {
        console.error('[website PATCH] slug uniqueness check failed:', {
          code: dupErr.code,
          message: dupErr.message,
          pharmacyId: id,
        });
        return NextResponse.json(
          { error: 'Unable to validate public URL slug right now.' },
          { status: 500 },
        );
      }
      if (duplicate) {
        return NextResponse.json(
          { error: 'This slug is already in use. Please choose a different slug.' },
          { status: 409 },
        );
      }
      // Defer updating `pharmacies.slug` until AFTER `pharmacy_settings` succeeds
      // so a failed settings write can never leave the slug partially changed.
      nextSlug = candidateSlug;
      pendingSlugChange = true;
    }

    // Strictly update ONLY pharmacy information columns — never touch stock display columns
    // or legacy public-website columns (`show_stock_status`, `show_mrp_disclosure`, etc.).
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
    // Strictly update ONLY medicine stock display columns — never touch pharmacy info columns
    // or legacy public-website columns (`show_stock_status`, `show_mrp_disclosure`, etc.).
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

  // Capture previous values of only the columns we are modifying for safe rollback
  // if a subsequent `pharmacies.slug` update fails.
  const hadExistingSettingsRow = Boolean(existingSettings);
  const previousSnapshot: Record<string, unknown> = {};
  if (existingSettings) {
    const existingRecord = existingSettings as unknown as Record<string, unknown>;
    for (const col of Object.keys(patchColumns)) {
      if (Object.prototype.hasOwnProperty.call(existingRecord, col)) {
        previousSnapshot[col] = existingRecord[col];
      }
    }
  }

  let saved: PharmacySettingsRow | null = null;
  let saveErr: { code?: string; message: string; hint?: string; details?: string } | null = null;

  if (hadExistingSettingsRow) {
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
    const isMissingColumn =
      saveErr?.code === 'PGRST204' ||
      saveErr?.code === '42703' ||
      /could not find the .* column|column .* does not exist|schema cache/i.test(
        saveErr?.message ?? '',
      );

    console.error('[website PATCH] pharmacy_settings save failed:', {
      code: saveErr?.code,
      message: saveErr?.message,
      hint: saveErr?.hint,
      details: saveErr?.details,
      pharmacyId: id,
      section,
      attemptedColumns: Object.keys(patchColumns),
    });

    if (isMissingColumn) {
      return NextResponse.json(
        {
          error:
            'Website settings database columns are not yet available. Apply supabase/migrations/20261230_complete_pharmacy_settings.sql and reload the schema cache.',
          code: 'SETTINGS_COLUMNS_MISSING',
        },
        { status: 503 },
      );
    }

    return NextResponse.json(
      { error: 'Unable to save settings right now. Please try again.', code: 'SETTINGS_SAVE_FAILED' },
      { status: 500 },
    );
  }

  // Now commit the deferred slug update. If it fails, roll back `pharmacy_settings`
  // so the two tables stay consistent and no partial save is left behind.
  if (pendingSlugChange) {
    const { error: slugUpdateErr } = await auth.admin
      .from('pharmacies')
      .update({ slug: nextSlug, updated_at: now })
      .eq('id', id);

    if (slugUpdateErr) {
      console.error('[website PATCH] slug update failed; rolling back settings:', {
        code: slugUpdateErr.code,
        message: slugUpdateErr.message,
        pharmacyId: id,
      });

      if (hadExistingSettingsRow && Object.keys(previousSnapshot).length > 0) {
        await auth.admin
          .from('pharmacy_settings')
          .update(previousSnapshot)
          .eq('pharmacy_id', id);
      } else if (!hadExistingSettingsRow) {
        await auth.admin.from('pharmacy_settings').delete().eq('pharmacy_id', id);
      }

      const isSlugConflict = slugUpdateErr.code === '23505';
      return NextResponse.json(
        {
          error: isSlugConflict
            ? 'This slug is already in use. Please choose a different slug.'
            : 'Unable to update public URL slug. No changes were saved.',
        },
        { status: isSlugConflict ? 409 : 500 },
      );
    }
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
