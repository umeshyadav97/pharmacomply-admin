import {
  BulkImportResult,
  CreateMedicineInput,
  MedicineActionContext,
  MedicineRepository,
  UpdateMedicineInput,
} from '@/lib/repositories/interfaces/medicine-repository';
import { mapMedicineRow } from '@/lib/repositories/supabase/mappers';
import { createSupabase } from '@/lib/supabase';
import { Medicine } from '@/lib/types';

function toDbStockStatus(quantity: number, minimumStock: number): 'Available' | 'Limited Stock' | 'Out of Stock' {
  if (quantity <= 0) return 'Out of Stock';
  if (quantity <= minimumStock) return 'Limited Stock';
  return 'Available';
}

export class SupabaseMedicineRepository implements MedicineRepository {
  async listByPharmacy(pharmacyId: string): Promise<Medicine[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('medicines')
      .select('*')
      .eq('pharmacy_id', pharmacyId)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load medicines from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapMedicineRow);
  }

  async listAll(): Promise<Medicine[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('medicines')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load medicines from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapMedicineRow);
  }

  async getById(id: string): Promise<Medicine | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('medicines')
      .select('*')
      .eq('id', id)
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    return data ? mapMedicineRow(data) : null;
  }

  async create(input: CreateMedicineInput, context?: MedicineActionContext): Promise<Medicine> {
    if (context?.expectedPharmacyId && input.pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot create medicines for another pharmacy.');
    }
    const now = new Date().toISOString();
    const quantity = Math.max(0, Math.floor(input.stock));
    const minimumStock = Math.max(0, Math.floor(input.lowStockThreshold));

    const payload: Record<string, unknown> = {
      pharmacy_id: input.pharmacyId,
      name: input.name.trim(),
      generic_name: input.genericName.trim() || null,
      brand_name: input.brand?.trim() || null,
      manufacturer: input.manufacturer?.trim() || null,
      batch_number: input.batchNumber?.trim() || null,
      category: input.category.trim() || 'General',
      quantity,
      stock_unit: input.unit.trim() || 'Strips',
      minimum_stock: minimumStock,
      status: toDbStockStatus(quantity, minimumStock),
      expiry_date: input.expiryDate || null,
      is_published: Boolean(input.isPublic),
      last_updated_at: now,
    };

    // Only write hospital monetary disclosure fields when explicitly supplied.
    if (input.ptr !== undefined) payload.ptr = input.ptr;
    if (input.ptc !== undefined) payload.ptc = input.ptc;

    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('medicines')
      .insert(payload)
      .select('*')
      .single<Record<string, unknown>>();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to create medicine.');
    }
    return mapMedicineRow(data);
  }

  async update(
    id: string,
    patch: UpdateMedicineInput,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<Medicine> {
    const scopePharmacyId = expectedPharmacyId ?? context?.expectedPharmacyId;
    const now = new Date().toISOString();
    const updates: Record<string, unknown> = {
      updated_at: now,
      last_updated_at: now,
    };
    if (patch.name !== undefined) updates.name = patch.name.trim();
    if (patch.genericName !== undefined) updates.generic_name = patch.genericName.trim() || null;
    if (patch.brand !== undefined) updates.brand_name = patch.brand.trim() || null;
    if (patch.manufacturer !== undefined) updates.manufacturer = patch.manufacturer.trim() || null;
    if (patch.batchNumber !== undefined) updates.batch_number = patch.batchNumber.trim() || null;
    if (patch.category !== undefined) updates.category = patch.category.trim() || 'General';
    if (patch.stock !== undefined) updates.quantity = Math.max(0, Math.floor(patch.stock));
    if (patch.unit !== undefined) updates.stock_unit = patch.unit.trim();
    if (patch.lowStockThreshold !== undefined) {
      updates.minimum_stock = Math.max(0, Math.floor(patch.lowStockThreshold));
    }
    if (patch.expiryDate !== undefined) updates.expiry_date = patch.expiryDate || null;
    if (patch.isPublic !== undefined) updates.is_published = Boolean(patch.isPublic);
    if (patch.ptr !== undefined) updates.ptr = patch.ptr;
    if (patch.ptc !== undefined) updates.ptc = patch.ptc;

    const supabase = createSupabase();
    if (patch.stock !== undefined || patch.lowStockThreshold !== undefined) {
      const { data: current } = await supabase
        .from('medicines')
        .select('quantity, minimum_stock')
        .eq('id', id)
        .maybeSingle<{ quantity: number | null; minimum_stock: number | null }>();
      const nextQty =
        patch.stock !== undefined ? Math.max(0, Math.floor(patch.stock)) : Number(current?.quantity ?? 0);
      const nextMin =
        patch.lowStockThreshold !== undefined
          ? Math.max(0, Math.floor(patch.lowStockThreshold))
          : Number(current?.minimum_stock ?? 5);
      updates.status = toDbStockStatus(nextQty, nextMin);
    }

    let query = supabase.from('medicines').update(updates).eq('id', id);
    if (scopePharmacyId) {
      query = query.eq('pharmacy_id', scopePharmacyId);
    }
    const { data, error } = await query.select('*').single<Record<string, unknown>>();
    if (error || !data) {
      throw new Error(error?.message || 'Unable to update medicine.');
    }
    return mapMedicineRow(data);
  }

  async delete(
    id: string,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<void> {
    const scopePharmacyId = expectedPharmacyId ?? context?.expectedPharmacyId;
    const supabase = createSupabase();
    let query = supabase.from('medicines').delete().eq('id', id);
    if (scopePharmacyId) {
      query = query.eq('pharmacy_id', scopePharmacyId);
    }
    const { error } = await query;
    if (error) throw new Error(error.message);
  }

  async bulkImport(
    pharmacyId: string,
    items: Array<Omit<CreateMedicineInput, 'pharmacyId'> & { rowNumber: number }>,
    context?: MedicineActionContext,
  ): Promise<BulkImportResult> {
    const imported: Medicine[] = [];
    const failed: BulkImportResult['failed'] = [];
    for (const item of items) {
      try {
        const created = await this.create({ ...item, pharmacyId }, context);
        imported.push(created);
      } catch (err) {
        failed.push({
          rowNumber: item.rowNumber,
          name: item.name,
          reason: err instanceof Error ? err.message : 'Failed to insert record.',
        });
      }
    }
    return { imported, skippedDuplicates: [], failed };
  }
}
