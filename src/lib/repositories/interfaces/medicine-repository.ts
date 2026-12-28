import { Medicine, PermissionKey } from '@/lib/types';

export interface CreateMedicineInput {
  pharmacyId: string;
  name: string;
  genericName: string;
  category: string;
  brand?: string;
  manufacturer?: string;
  batchNumber?: string;
  stock: number;
  unit: string;
  lowStockThreshold: number;
  expiryDate?: string;
  ptr?: number;
  ptc?: number;
  price?: number;
  description?: string;
  isPublic: boolean;
}

export type UpdateMedicineInput = Partial<Omit<CreateMedicineInput, 'pharmacyId'>>;

export interface MedicineActionContext {
  permissions?: PermissionKey[];
  expectedPharmacyId?: string;
}

export interface BulkImportResult {
  imported: Medicine[];
  skippedDuplicates: Array<{ rowNumber: number; name: string; batchNumber?: string; reason: string }>;
  failed: Array<{ rowNumber: number; name: string; reason: string }>;
}

export interface MedicineRepository {
  listByPharmacy(pharmacyId: string): Promise<Medicine[]>;
  listAll(): Promise<Medicine[]>;
  getById(id: string): Promise<Medicine | null>;
  create(input: CreateMedicineInput, context?: MedicineActionContext): Promise<Medicine>;
  update(
    id: string,
    patch: UpdateMedicineInput,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<Medicine>;
  delete(
    id: string,
    expectedPharmacyId?: string,
    context?: MedicineActionContext,
  ): Promise<void>;
  bulkImport(
    pharmacyId: string,
    items: Array<Omit<CreateMedicineInput, 'pharmacyId'> & { rowNumber: number }>,
    context?: MedicineActionContext,
  ): Promise<BulkImportResult>;
}
