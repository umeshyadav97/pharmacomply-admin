import {
  BatchRepository,
  CreateBatchInput,
  UpdateBatchInput,
} from '@/lib/repositories/interfaces/batch-repository';
import { MedicineActionContext } from '@/lib/repositories/interfaces/medicine-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { Medicine, MedicineBatch, PermissionKey } from '@/lib/types';
import { aggregateMedicineWithBatches, generateId } from '@/lib/utils';

function assertAnyPermission(
  permissions: PermissionKey[] | undefined,
  required: PermissionKey[],
): void {
  if (!permissions) return;
  if (!required.some((r) => permissions.includes(r))) {
    throw new Error(`Unauthorized: missing required permission (${required.join(' or ')}).`);
  }
}

export function syncMedicineRollupFromBatches(medicineId: string): void {
  const medicines = storageAdapter.get<Medicine[]>(STORAGE_KEYS.medicines) ?? [];
  const batches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
  const index = medicines.findIndex((m) => m.id === medicineId);
  if (index === -1) return;

  const matchingBatches = batches.filter((b) => b.medicineId === medicineId);
  const aggregated = aggregateMedicineWithBatches(medicines[index], matchingBatches);
  medicines[index] = {
    ...medicines[index],
    stock: aggregated.stock,
    unit: aggregated.unit,
    lowStockThreshold: aggregated.lowStockThreshold,
    batchNumber: aggregated.batchNumber,
    expiryDate: aggregated.expiryDate,
    isPublic: aggregated.isPublic,
    status: aggregated.status,
    updatedAt: new Date().toISOString(),
  };
  storageAdapter.set(STORAGE_KEYS.medicines, medicines);
}

export class LocalBatchRepository implements BatchRepository {
  private readAll(): MedicineBatch[] {
    return storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches) ?? [];
  }

  private writeAll(items: MedicineBatch[]): void {
    storageAdapter.set(STORAGE_KEYS.medicineBatches, items);
  }

  async listByPharmacy(pharmacyId: string): Promise<MedicineBatch[]> {
    return this.readAll()
      .filter((b) => b.pharmacyId === pharmacyId)
      .sort((a, b) => Date.parse(a.expiryDate || '9999-12-31') - Date.parse(b.expiryDate || '9999-12-31'));
  }

  async listByMedicine(medicineId: string): Promise<MedicineBatch[]> {
    return this.readAll()
      .filter((b) => b.medicineId === medicineId)
      .sort((a, b) => Date.parse(a.expiryDate || '9999-12-31') - Date.parse(b.expiryDate || '9999-12-31'));
  }

  async getById(id: string): Promise<MedicineBatch | null> {
    return this.readAll().find((b) => b.id === id) ?? null;
  }

  async create(input: CreateBatchInput, context?: MedicineActionContext): Promise<MedicineBatch> {
    assertAnyPermission(context?.permissions, ['inventory.create', 'inventory.update']);
    if (context?.expectedPharmacyId && input.pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot add a batch to another pharmacy.');
    }

    const items = this.readAll();
    const normalizedBatch = input.batchNumber.trim().toLowerCase();
    if (
      items.some(
        (b) =>
          b.medicineId === input.medicineId &&
          b.batchNumber.trim().toLowerCase() === normalizedBatch,
      )
    ) {
      throw new Error(`Batch "${input.batchNumber}" already exists for this medicine.`);
    }

    const now = new Date().toISOString();
    const batch: MedicineBatch = {
      id: generateId('bat'),
      medicineId: input.medicineId,
      pharmacyId: input.pharmacyId,
      batchNumber: input.batchNumber.trim(),
      quantity: Math.max(0, Math.floor(input.quantity)),
      unit: input.unit.trim(),
      expiryDate: input.expiryDate.trim(),
      lowStockThreshold: Math.max(0, Math.floor(input.lowStockThreshold)),
      publicVisibility: Boolean(input.publicVisibility),
      createdAt: now,
      updatedAt: now,
    };

    this.writeAll([batch, ...items]);
    syncMedicineRollupFromBatches(input.medicineId);
    return batch;
  }

  async update(
    id: string,
    patch: UpdateBatchInput,
    context?: MedicineActionContext,
  ): Promise<MedicineBatch> {
    assertAnyPermission(context?.permissions, ['inventory.update']);

    const items = this.readAll();
    const index = items.findIndex((b) => b.id === id);
    if (index === -1) throw new Error('Batch record not found.');

    const current = items[index];
    if (context?.expectedPharmacyId && current.pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot update a batch for another pharmacy.');
    }

    if (patch.batchNumber) {
      const normalized = patch.batchNumber.trim().toLowerCase();
      if (
        items.some(
          (b) =>
            b.id !== id &&
            b.medicineId === current.medicineId &&
            b.batchNumber.trim().toLowerCase() === normalized,
        )
      ) {
        throw new Error(`Batch "${patch.batchNumber}" already exists for this medicine.`);
      }
    }

    const updated: MedicineBatch = {
      ...current,
      ...patch,
      batchNumber: patch.batchNumber !== undefined ? patch.batchNumber.trim() : current.batchNumber,
      quantity:
        patch.quantity !== undefined ? Math.max(0, Math.floor(patch.quantity)) : current.quantity,
      lowStockThreshold:
        patch.lowStockThreshold !== undefined
          ? Math.max(0, Math.floor(patch.lowStockThreshold))
          : current.lowStockThreshold,
      expiryDate: patch.expiryDate !== undefined ? patch.expiryDate.trim() : current.expiryDate,
      updatedAt: new Date().toISOString(),
    };

    items[index] = updated;
    this.writeAll(items);
    syncMedicineRollupFromBatches(current.medicineId);
    return updated;
  }

  async delete(id: string, context?: MedicineActionContext): Promise<void> {
    assertAnyPermission(context?.permissions, ['inventory.delete']);

    const items = this.readAll();
    const target = items.find((b) => b.id === id);
    if (!target) throw new Error('Batch record not found.');
    if (context?.expectedPharmacyId && target.pharmacyId !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot delete a batch from another pharmacy.');
    }

    this.writeAll(items.filter((b) => b.id !== id));
    syncMedicineRollupFromBatches(target.medicineId);
  }
}
