import {
  BulkImportResult,
  CreateMedicineInput,
  MedicineActionContext,
  MedicineRepository,
  UpdateMedicineInput,
} from '@/lib/repositories/interfaces/medicine-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { Medicine, MedicineBatch, PermissionKey } from '@/lib/types';
import { computeAvailability, generateId } from '@/lib/utils';
import { syncMedicineRollupFromBatches } from '@/lib/repositories/local/local-batch-repository';

function assertPermission(
  permissions: PermissionKey[] | undefined,
  required: PermissionKey,
): void {
  if (permissions && !permissions.includes(required)) {
    throw new Error(`Unauthorized: missing required permission "${required}".`);
  }
}

function buildDuplicateKey(name: string, batchNumber?: string): string {
  return `${name.trim().toLowerCase()}::${(batchNumber ?? '').trim().toLowerCase()}`;
}

export class LocalMedicineRepository implements MedicineRepository {
  private readAll(): Medicine[] {
    return storageAdapter.get<Medicine[]>(STORAGE_KEYS.medicines) ?? [];
  }

  private writeAll(items: Medicine[]): void {
    storageAdapter.set(STORAGE_KEYS.medicines, items);
  }

  async listByPharmacy(pharmacyId: string): Promise<Medicine[]> {
    return this.readAll()
      .filter((m) => m.pharmacyId === pharmacyId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async listAll(): Promise<Medicine[]> {
    return [...this.readAll()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getById(id: string): Promise<Medicine | null> {
    return this.readAll().find((m) => m.id === id) ?? null;
  }

  async create(input: CreateMedicineInput, context?: MedicineActionContext): Promise<Medicine> {
    assertPermission(context?.permissions, 'inventory.create');
    if (context?.expectedPharmacyId && input.pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot create medicine for another pharmacy.');
    }

    const items = this.readAll();
    const now = new Date().toISOString();
    const medicine: Medicine = {
      id: generateId('med'),
      pharmacyId: input.pharmacyId,
      name: input.name,
      genericName: input.genericName,
      category: input.category,
      brand: input.brand,
      manufacturer: input.manufacturer,
      batchNumber: input.batchNumber,
      stock: input.stock,
      unit: input.unit,
      lowStockThreshold: input.lowStockThreshold,
      expiryDate: input.expiryDate,
      ptr: input.ptr,
      ptc: input.ptc,
      price: input.price,
      description: input.description,
      isPublic: input.isPublic,
      status: computeAvailability(input.stock, input.lowStockThreshold),
      createdAt: now,
      updatedAt: now,
    };
    this.writeAll([medicine, ...items]);

    // Always store stock as an independent MedicineBatch record when batch/quantity is supplied.
    if (input.batchNumber && input.batchNumber.trim()) {
      const batches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
      const batch: MedicineBatch = {
        id: generateId('bat'),
        medicineId: medicine.id,
        pharmacyId: medicine.pharmacyId,
        batchNumber: input.batchNumber.trim(),
        quantity: Math.max(0, Math.floor(input.stock)),
        unit: input.unit,
        expiryDate: input.expiryDate ?? '',
        lowStockThreshold: Math.max(0, Math.floor(input.lowStockThreshold)),
        publicVisibility: Boolean(input.isPublic),
        createdAt: now,
        updatedAt: now,
      };
      storageAdapter.set(STORAGE_KEYS.medicineBatches, [batch, ...batches]);
      syncMedicineRollupFromBatches(medicine.id);
    }

    return medicine;
  }

  async update(
    id: string,
    patch: UpdateMedicineInput,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<Medicine> {
    assertPermission(context?.permissions, 'inventory.update');

    const items = this.readAll();
    const index = items.findIndex((m) => m.id === id);
    if (index === -1) throw new Error('Medicine record not found.');

    const current = items[index];
    const scopePharmacyId = context?.expectedPharmacyId ?? expectedPharmacyId;
    if (scopePharmacyId && current.pharmacyId !== scopePharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s medicine record.');
    }

    const nextStock = patch.stock ?? current.stock;
    const nextThreshold = patch.lowStockThreshold ?? current.lowStockThreshold;
    const now = new Date().toISOString();
    const updated: Medicine = {
      ...current,
      ...patch,
      status: computeAvailability(nextStock, nextThreshold),
      updatedAt: now,
    };
    items[index] = updated;
    this.writeAll(items);

    // Keep single-batch medicines in sync without ever merging distinct multi-batch records.
    const batches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
    const matching = batches.filter((b) => b.medicineId === id);
    if (matching.length === 1) {
      const bIdx = batches.findIndex((b) => b.id === matching[0].id);
      if (bIdx !== -1) {
        batches[bIdx] = {
          ...batches[bIdx],
          quantity:
            patch.stock !== undefined
              ? Math.max(0, Math.floor(patch.stock))
              : batches[bIdx].quantity,
          unit: patch.unit ?? batches[bIdx].unit,
          batchNumber:
            patch.batchNumber !== undefined
              ? patch.batchNumber.trim()
              : batches[bIdx].batchNumber,
          expiryDate:
            patch.expiryDate !== undefined
              ? patch.expiryDate.trim()
              : batches[bIdx].expiryDate,
          lowStockThreshold:
            patch.lowStockThreshold !== undefined
              ? Math.max(0, Math.floor(patch.lowStockThreshold))
              : batches[bIdx].lowStockThreshold,
          publicVisibility:
            patch.isPublic !== undefined ? patch.isPublic : batches[bIdx].publicVisibility,
          updatedAt: now,
        };
        storageAdapter.set(STORAGE_KEYS.medicineBatches, batches);
        syncMedicineRollupFromBatches(id);
      }
    } else if (matching.length === 0 && patch.batchNumber && patch.batchNumber.trim()) {
      const createdBatch: MedicineBatch = {
        id: generateId('bat'),
        medicineId: id,
        pharmacyId: current.pharmacyId,
        batchNumber: patch.batchNumber.trim(),
        quantity: Math.max(0, Math.floor(nextStock)),
        unit: patch.unit ?? current.unit,
        expiryDate: patch.expiryDate?.trim() ?? '',
        lowStockThreshold: Math.max(0, Math.floor(nextThreshold)),
        publicVisibility: patch.isPublic !== undefined ? patch.isPublic : current.isPublic,
        createdAt: now,
        updatedAt: now,
      };
      storageAdapter.set(STORAGE_KEYS.medicineBatches, [createdBatch, ...batches]);
      syncMedicineRollupFromBatches(id);
    } else if (matching.length > 1) {
      // Preserve every batch's own number, quantity, and expiry date.
      // Only propagate explicit shared lowStockThreshold / publicVisibility updates.
      let dirty = false;
      const nextBatches = batches.map((b) => {
        if (b.medicineId !== id) return b;
        const patchThreshold =
          patch.lowStockThreshold !== undefined
            ? Math.max(0, Math.floor(patch.lowStockThreshold))
            : b.lowStockThreshold;
        const patchPublic = patch.isPublic !== undefined ? patch.isPublic : b.publicVisibility;
        if (patchThreshold !== b.lowStockThreshold || patchPublic !== b.publicVisibility) {
          dirty = true;
          return {
            ...b,
            lowStockThreshold: patchThreshold,
            publicVisibility: patchPublic,
            updatedAt: now,
          };
        }
        return b;
      });
      if (dirty) {
        storageAdapter.set(STORAGE_KEYS.medicineBatches, nextBatches);
        syncMedicineRollupFromBatches(id);
      }
    }

    const latest = this.readAll().find((m) => m.id === id);
    return latest ?? updated;
  }

  async delete(
    id: string,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<void> {
    assertPermission(context?.permissions, 'inventory.delete');

    const items = this.readAll();
    const target = items.find((m) => m.id === id);
    if (!target) throw new Error('Medicine record not found.');
    const scopePharmacyId = context?.expectedPharmacyId ?? expectedPharmacyId;
    if (scopePharmacyId && target.pharmacyId !== scopePharmacyId) {
      throw new Error('Unauthorized: cannot delete another pharmacy’s medicine record.');
    }
    this.writeAll(items.filter((m) => m.id !== id));
    const batches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
    storageAdapter.set(
      STORAGE_KEYS.medicineBatches,
      batches.filter((b) => b.medicineId !== id),
    );
  }

  async bulkImport(
    pharmacyId: string,
    incoming: Array<Omit<CreateMedicineInput, 'pharmacyId'> & { rowNumber: number }>,
    context?: MedicineActionContext,
  ): Promise<BulkImportResult> {
    assertPermission(context?.permissions, 'inventory.import');
    if (context?.expectedPharmacyId && pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot import inventory into another pharmacy.');
    }

    const existingAll = this.readAll();
    const existingKeys = new Set(
      existingAll
        .filter((m) => m.pharmacyId === pharmacyId)
        .map((m) => buildDuplicateKey(m.name, m.batchNumber)),
    );

    const imported: Medicine[] = [];
    const skippedDuplicates: BulkImportResult['skippedDuplicates'] = [];
    const failed: BulkImportResult['failed'] = [];
    const now = new Date().toISOString();

    for (const row of incoming) {
      if (!row.name || !row.name.trim()) {
        failed.push({
          rowNumber: row.rowNumber,
          name: row.name || '(empty)',
          reason: 'Medicine name is required.',
        });
        continue;
      }

      const key = buildDuplicateKey(row.name, row.batchNumber);
      if (existingKeys.has(key)) {
        skippedDuplicates.push({
          rowNumber: row.rowNumber,
          name: row.name,
          batchNumber: row.batchNumber,
          reason: row.batchNumber
            ? `Duplicate medicine & batch (${row.batchNumber}) already exists.`
            : 'Duplicate medicine name already exists in this pharmacy.',
        });
        continue;
      }

      existingKeys.add(key);
      imported.push({
        id: generateId('med'),
        pharmacyId,
        name: row.name.trim(),
        genericName: row.genericName?.trim() ?? '',
        category: row.category?.trim() || 'General',
        brand: row.brand?.trim() || undefined,
        manufacturer: row.manufacturer?.trim() || undefined,
        batchNumber: row.batchNumber?.trim() || undefined,
        stock: Math.max(0, Math.floor(row.stock)),
        unit: row.unit?.trim() || 'units',
        lowStockThreshold: Math.max(0, Math.floor(row.lowStockThreshold)),
        expiryDate: row.expiryDate?.trim() || undefined,
        price: row.price,
        description: row.description?.trim() || undefined,
        isPublic: Boolean(row.isPublic),
        status: computeAvailability(
          Math.max(0, Math.floor(row.stock)),
          Math.max(0, Math.floor(row.lowStockThreshold)),
        ),
        createdAt: now,
        updatedAt: now,
      });
    }

    if (imported.length > 0) {
      this.writeAll([...imported.reverse(), ...existingAll]);
      const batches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
      const newBatches: MedicineBatch[] = imported.map((med) => ({
        id: generateId('bat'),
        medicineId: med.id,
        pharmacyId: med.pharmacyId,
        batchNumber: med.batchNumber?.trim() || 'BATCH-IMPORT',
        quantity: Math.max(0, Math.floor(med.stock)),
        unit: med.unit,
        expiryDate: med.expiryDate ?? '',
        lowStockThreshold: Math.max(0, Math.floor(med.lowStockThreshold)),
        publicVisibility: Boolean(med.isPublic),
        createdAt: now,
        updatedAt: now,
      }));
      storageAdapter.set(STORAGE_KEYS.medicineBatches, [...newBatches, ...batches]);
    }

    return {
      imported,
      skippedDuplicates,
      failed,
    };
  }
}
