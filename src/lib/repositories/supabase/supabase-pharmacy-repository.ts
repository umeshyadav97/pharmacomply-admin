import {
  CreatePharmacyInput,
  PharmacyActionContext,
  PharmacyRepository,
} from '@/lib/repositories/interfaces/pharmacy-repository';
import {
  mapLicenseRow,
  mapPharmacyRow,
} from '@/lib/repositories/supabase/mappers';
import { createSupabase } from '@/lib/supabase';
import { DrugLicense, DrugLicenseRecord, Pharmacy, StockPublicationInfo, WebsiteSettings } from '@/lib/types';
import {
  WebsiteUrlType,
  validatePharmacySlug,
  validateWebsiteUrlSlug,
} from '@/lib/validation/schemas';

const PUBLIC_BASE_URL = 'https://pharmacomply.health';

/**
 * Supabase-backed PharmacyRepository.
 * Always queries real Supabase tables under RLS — never falls back to local demo data.
 */
export class SupabasePharmacyRepository implements PharmacyRepository {
  async list(): Promise<Pharmacy[]> {
    const supabase = createSupabase();
    const { data: rows, error } = await supabase
      .from('pharmacies')
      .select('*')
      .order('created_at', { ascending: true });

    if (error) {
      throw new Error(`Failed to load pharmacies from Supabase: ${error.message}`);
    }

    const pharmacyRows = (rows ?? []) as Array<Record<string, unknown>>;
    if (pharmacyRows.length === 0) return [];

    // Best-effort enrichment from related tables (gracefully handles missing/RLS-restricted optional tables).
    const [settingsRes, licensesRes, publicationsRes, ownersRes] = await Promise.all([
      supabase.from('pharmacy_settings').select('*'),
      supabase.from('drug_licences').select('*'),
      supabase
        .from('stock_publications')
        .select('pharmacy_id, is_published, last_published_at, publish_source_note')
        .order('updated_at', { ascending: false }),
      supabase.from('profiles').select('id, pharmacy_id').eq('role', 'pharmacy_owner'),
    ]);

    const settingsByPharmacy = new Map<string, Record<string, unknown>>();
    if (!settingsRes.error) {
      for (const s of (settingsRes.data ?? []) as Array<Record<string, unknown>>) {
        settingsByPharmacy.set(String(s.pharmacy_id), s);
      }
    }

    const primaryLicenseByPharmacy = new Map<string, DrugLicenseRecord>();
    if (!licensesRes.error) {
      for (const raw of (licensesRes.data ?? []) as Array<Record<string, unknown>>) {
        const mapped = mapLicenseRow(raw);
        if (!primaryLicenseByPharmacy.has(mapped.pharmacyId)) {
          primaryLicenseByPharmacy.set(mapped.pharmacyId, mapped);
        }
      }
    }

    const pubByPharmacy = new Map<string, StockPublicationInfo>();
    if (!publicationsRes.error) {
      for (const p of (publicationsRes.data ?? []) as Array<Record<string, unknown>>) {
        const pid = String(p.pharmacy_id);
        if (!pubByPharmacy.has(pid)) {
          pubByPharmacy.set(pid, {
            status: p.is_published === true ? 'published' : 'unpublished',
            frequency: 'weekly',
            lastPublishedAt:
              typeof p.last_published_at === 'string' ? p.last_published_at : null,
            nextDueAt: null,
            publishSourceNote:
              typeof p.publish_source_note === 'string' ? p.publish_source_note : null,
          });
        }
      }
    }

    const ownerByPharmacy = new Map<string, string>();
    if (!ownersRes.error) {
      for (const o of (ownersRes.data ?? []) as Array<{ id: string; pharmacy_id: string | null }>) {
        if (o.pharmacy_id && !ownerByPharmacy.has(o.pharmacy_id)) {
          ownerByPharmacy.set(o.pharmacy_id, o.id);
        }
      }
    }

    return pharmacyRows.map((row) => {
      const id = String(row.id);
      return mapPharmacyRow(row, {
        settingsRow: settingsByPharmacy.get(id) ?? null,
        primaryLicense: primaryLicenseByPharmacy.get(id) ?? null,
        stockPublication: pubByPharmacy.get(id) ?? null,
        ownerId: ownerByPharmacy.get(id) ?? null,
      });
    });
  }

  async getById(id: string): Promise<Pharmacy | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('pharmacies')
      .select('*')
      .eq('id', id)
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    if (!data) return null;

    const { data: settings } = await supabase
      .from('pharmacy_settings')
      .select('*')
      .eq('pharmacy_id', id)
      .maybeSingle<Record<string, unknown>>();

    return mapPharmacyRow(data, { settingsRow: settings ?? null });
  }

  async getBySlug(slug: string): Promise<Pharmacy | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('pharmacies')
      .select('*')
      .eq('slug', slug.toLowerCase())
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    if (!data) return null;
    return mapPharmacyRow(data);
  }

  async create(input: CreatePharmacyInput, context?: PharmacyActionContext): Promise<Pharmacy> {
    if (context?.actorRoleId && context.actorRoleId !== 'super_admin') {
      throw new Error('Unauthorized: only Super Admin can create pharmacies.');
    }
    const urlType: WebsiteUrlType =
      input.websiteUrlType === 'subdomain' ? 'subdomain' : 'path';
    const slug = input.slug.trim().toLowerCase();
    const slugErr = validateWebsiteUrlSlug(slug, urlType);
    if (slugErr) throw new Error(slugErr);

    if (input.pharmacyType !== 'retail' && input.pharmacyType !== 'hospital') {
      throw new Error('Pharmacy type must be "retail" or "hospital".');
    }

    const supabase = createSupabase();
    const { data: existingSlug, error: slugLookupErr } = await supabase
      .from('pharmacies')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();

    if (slugLookupErr) {
      throw new Error(`Unable to verify slug availability: ${slugLookupErr.message}`);
    }
    if (existingSlug) {
      throw new Error(
        urlType === 'subdomain'
          ? 'This subdomain is already in use as an existing pharmacy slug. Please choose a different value.'
          : 'This slug is already in use. Please choose a different slug.',
      );
    }

    if (urlType === 'subdomain') {
      const { data: existingSubdomain, error: subLookupErr } = await supabase
        .from('pharmacy_settings')
        .select('pharmacy_id')
        .ilike('subdomain', slug)
        .maybeSingle();

      if (subLookupErr) {
        throw new Error(`Unable to verify subdomain availability: ${subLookupErr.message}`);
      }
      if (existingSubdomain) {
        throw new Error('This subdomain is already in use. Please choose a different subdomain.');
      }
    }

    const { data, error } = await supabase
      .from('pharmacies')
      .insert({
        name: input.name.trim(),
        slug,
        address: input.address.trim(),
        city: input.city.trim(),
        state: input.state.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        opening_hours: input.openingHours.trim(),
        description: input.about?.trim() || null,
        status: 'active',
        pharmacy_type: input.pharmacyType,
      })
      .select('*')
      .single<Record<string, unknown>>();

    if (error || !data) {
      if (error?.code === '23505') {
        throw new Error(
          urlType === 'subdomain'
            ? 'This subdomain/slug is already in use. Please choose a different value.'
            : 'This slug is already in use. Please choose a different slug.',
        );
      }
      throw new Error(error?.message || 'Unable to register pharmacy.');
    }

    const createdId = String(data.id);
    const settingsPayload = {
      pharmacy_id: createdId,
      public_base_url: PUBLIC_BASE_URL,
      subdomain: urlType === 'subdomain' ? slug : null,
      custom_domain: null,
      updated_at: new Date().toISOString(),
    };

    const { data: savedSettings, error: settingsError } = await supabase
      .from('pharmacy_settings')
      .upsert(settingsPayload, { onConflict: 'pharmacy_id' })
      .select('*')
      .single<Record<string, unknown>>();

    if (settingsError || !savedSettings) {
      // Best-effort rollback so registration never leaves an unconfigured pharmacy silently.
      const { error: rollbackErr } = await supabase
        .from('pharmacies')
        .delete()
        .eq('id', createdId);
      if (settingsError?.code === '23505') {
        throw new Error('This subdomain is already in use. Please choose a different subdomain.');
      }
      if (settingsError?.code === '42501') {
        throw new Error(
          'Permission denied while saving pharmacy URL settings. Check RLS policies on public.pharmacy_settings.',
        );
      }
      throw new Error(
        `Pharmacy URL configuration could not be saved: ${settingsError?.message || 'unknown error'}.${rollbackErr ? ' Note: automatic pharmacy rollback also failed; review pharmacies list.' : ' Registration was rolled back.'}`,
      );
    }

    return mapPharmacyRow(data, { settingsRow: savedSettings });
  }

  async updateProfile(
    id: string,
    patch: Partial<Omit<Pharmacy, 'id' | 'license' | 'website' | 'createdAt'>>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.expectedPharmacyId && id !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy.');
    }

    // Map strictly to confirmed live `public.pharmacies` columns:
    // id, slug, name, short_name, logo_path, tagline, description, pharmacy_type, status,
    // address, city, state, pincode, phone, alternate_phone, email, opening_hours,
    // emergency_note, map_url, latitude, longitude, created_at, updated_at
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) updates.name = patch.name.trim();
    if (patch.address !== undefined) updates.address = patch.address.trim();
    if (patch.city !== undefined) updates.city = patch.city.trim();
    if (patch.state !== undefined) updates.state = patch.state.trim();
    if (patch.pinCode !== undefined) updates.pincode = patch.pinCode.trim() || null;
    if (patch.phone !== undefined) updates.phone = patch.phone.trim();
    if (patch.email !== undefined) updates.email = patch.email.trim();
    if (patch.openingHours !== undefined) updates.opening_hours = patch.openingHours.trim();
    if (patch.about !== undefined) updates.description = patch.about.trim() || null;
    if (patch.logoPath !== undefined) updates.logo_path = patch.logoPath?.trim() || null;
    if (patch.storePhotoPath !== undefined) {
      updates.store_photo_path = patch.storePhotoPath?.trim() || null;
    }
    if (patch.latitude !== undefined) {
      const latTrim = patch.latitude.trim();
      const latNum = latTrim ? Number(latTrim) : NaN;
      updates.latitude = Number.isFinite(latNum) ? latNum : null;
    }
    if (patch.longitude !== undefined) {
      const lngTrim = patch.longitude.trim();
      const lngNum = lngTrim ? Number(lngTrim) : NaN;
      updates.longitude = Number.isFinite(lngNum) ? lngNum : null;
    }
    if (patch.googleMapsUrl !== undefined) updates.map_url = patch.googleMapsUrl.trim() || null;
    if (patch.slug !== undefined && context?.actorRoleId === 'super_admin') {
      const slugErr = validatePharmacySlug(patch.slug);
      if (slugErr) throw new Error(slugErr);
      updates.slug = patch.slug.trim().toLowerCase();
    }
    if (patch.pharmacyType !== undefined && context?.actorRoleId === 'super_admin') {
      if (patch.pharmacyType !== 'retail' && patch.pharmacyType !== 'hospital') {
        throw new Error('Pharmacy type must be "retail" or "hospital".');
      }
      updates.pharmacy_type = patch.pharmacyType;
    }

    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('pharmacies')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single<Record<string, unknown>>();

    if (error || !data) {
      if (error?.code === '42703' || error?.code === 'PGRST204') {
        throw new Error(
          'Column pharmacies.store_photo_path is missing. Run migration 20261231_add_store_photo_path.sql in Supabase SQL Editor first.',
        );
      }
      throw new Error(error?.message || 'Unable to update pharmacy profile.');
    }
    return mapPharmacyRow(data);
  }

  async updateLicense(_id: string, _patch: Partial<DrugLicense>): Promise<Pharmacy> {
    throw new Error('Use DrugLicenseRepository to manage drug_licences records in Supabase.');
  }

  async updateWebsite(
    id: string,
    patch: Partial<WebsiteSettings>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.expectedPharmacyId && id !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s website settings.');
    }
    const section =
      patch.showMedicineStock !== undefined ||
      patch.showQuantities !== undefined ||
      patch.showMedicineBrandName !== undefined ||
      patch.showMedicineGenericName !== undefined ||
      patch.showMedicineManufacturer !== undefined ||
      patch.showLastStockUpdate !== undefined ||
      patch.showStockPublicationInfo !== undefined ||
      patch.showPtr !== undefined ||
      patch.showPtc !== undefined ||
      patch.showMrp !== undefined
        ? 'stock_display'
        : 'pharmacy_info';

    const res = await fetch(`/api/admin/pharmacies/${encodeURIComponent(id)}/website`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section, ...patch }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(body.error || 'Unable to update website settings.');
    }
    const refreshed = await this.getById(id);
    if (!refreshed) throw new Error('Pharmacy not found after update.');
    return refreshed;
  }

  async setActive(
    id: string,
    isActive: boolean,
    _onboardingStatus?: Pharmacy['onboardingStatus'],
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.actorRoleId && context.actorRoleId !== 'super_admin') {
      throw new Error('Unauthorized: only Super Admin can change pharmacy status.');
    }
    const res = await fetch(`/api/admin/pharmacies/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: isActive ? 'active' : 'inactive' }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(body.error || 'Unable to update pharmacy status.');
    }
    const refreshed = await this.getById(id);
    if (!refreshed) throw new Error('Pharmacy not found after status update.');
    return refreshed;
  }
}
