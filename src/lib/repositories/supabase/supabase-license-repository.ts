import {
  CreateDrugLicenseInput,
  DrugLicenseRepository,
  UpdateDrugLicenseInput,
} from '@/lib/repositories/interfaces/license-repository';
import { mapLicenseRow } from '@/lib/repositories/supabase/mappers';
import { createSupabase } from '@/lib/supabase';
import { DrugLicenseRecord } from '@/lib/types';

export class SupabaseDrugLicenseRepository implements DrugLicenseRepository {
  async listByPharmacy(pharmacyId: string): Promise<DrugLicenseRecord[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('drug_licences')
      .select('*')
      .eq('pharmacy_id', pharmacyId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load drug licences from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapLicenseRow);
  }

  async getById(id: string): Promise<DrugLicenseRecord | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('drug_licences')
      .select('*')
      .eq('id', id)
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    return data ? mapLicenseRow(data) : null;
  }

  async create(input: CreateDrugLicenseInput): Promise<DrugLicenseRecord> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('drug_licences')
      .insert({
        pharmacy_id: input.pharmacyId,
        licence_number: input.licenseNumber.trim(),
        licence_type: input.licenseType.trim(),
        holder_name: input.holderName?.trim() || null,
        issuing_authority: input.issuingAuthority.trim(),
        valid_from: input.issueDate || null,
        valid_until: input.expiryDate || null,
        premises_address: input.licensedPremises?.trim() || null,
        document_path: input.documentPath?.trim() || null,
      })
      .select('*')
      .single<Record<string, unknown>>();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to create drug licence.');
    }
    return mapLicenseRow(data);
  }

  async update(
    id: string,
    patch: UpdateDrugLicenseInput,
    expectedPharmacyId?: string,
  ): Promise<DrugLicenseRecord> {
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.licenseNumber !== undefined) updates.licence_number = patch.licenseNumber.trim();
    if (patch.licenseType !== undefined) updates.licence_type = patch.licenseType.trim();
    if (patch.holderName !== undefined) {
      updates.holder_name = patch.holderName.trim() || null;
    }
    if (patch.issuingAuthority !== undefined) {
      updates.issuing_authority = patch.issuingAuthority.trim();
    }
    if (patch.issueDate !== undefined) updates.valid_from = patch.issueDate || null;
    if (patch.expiryDate !== undefined) updates.valid_until = patch.expiryDate || null;
    if (patch.licensedPremises !== undefined) {
      updates.premises_address = patch.licensedPremises?.trim() || null;
    }
    if (patch.documentPath !== undefined) {
      updates.document_path = patch.documentPath?.trim() || null;
    }

    const supabase = createSupabase();
    let query = supabase.from('drug_licences').update(updates).eq('id', id);
    if (expectedPharmacyId) query = query.eq('pharmacy_id', expectedPharmacyId);
    const { data, error } = await query.select('*').single<Record<string, unknown>>();
    if (error || !data) {
      throw new Error(error?.message || 'Unable to update drug licence.');
    }
    return mapLicenseRow(data);
  }

  async delete(id: string, expectedPharmacyId?: string): Promise<void> {
    const supabase = createSupabase();
    let query = supabase.from('drug_licences').delete().eq('id', id);
    if (expectedPharmacyId) query = query.eq('pharmacy_id', expectedPharmacyId);
    const { error } = await query;
    if (error) throw new Error(error.message);
  }
}
