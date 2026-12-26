import { MedicineActionContext } from '@/lib/repositories/interfaces/medicine-repository';
import { MedicineBatch } from '@/lib/types';

export interface CreateBatchInput {
  medicineId: string;
  pharmacyId: string;
  batchNumber: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  lowStockThreshold: number;
  publicVisibility: boolean;
}

export type UpdateBatchInput = Partial<Omit<CreateBatchInput, 'medicineId' | 'pharmacyId'>>;

export interface BatchRepository {
  listByPharmacy(pharmacyId: string): Promise<MedicineBatch[]>;
  listByMedicine(medicineId: string): Promise<MedicineBatch[]>;
  getById(id: string): Promise<MedicineBatch | null>;
  create(input: CreateBatchInput, context?: MedicineActionContext): Promise<MedicineBatch>;
  update(
    id: string,
    patch: UpdateBatchInput,
    context?: MedicineActionContext,
  ): Promise<MedicineBatch>;
  delete(id: string, context?: MedicineActionContext): Promise<void>;
}
