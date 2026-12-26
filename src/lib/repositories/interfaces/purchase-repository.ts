import { PurchaseRecord } from '@/lib/types';

export interface CreatePurchaseRecordInput {
  pharmacyId: string;
  purchaseDate: string;
  supplierName: string;
  supplierAddress: string;
  supplierDrugLicenseNumber: string;
  purchaseInvoiceNumber: string;
  medicineId: string;
  batchId: string;
  batchNumber: string;
  manufacturer: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  invoiceDocumentPath?: string | null;
}

/**
 * Prepared repository interface for a separate Stock Purchase / Receive Stock workflow
 * aligned with Drugs and Cosmetics Rules, 1945 (Rule 65 statutory record separation).
 * Implement `SupabasePurchaseRepository` when moving to PostgreSQL + private Storage.
 */
export interface PurchaseRepository {
  listByPharmacy(pharmacyId: string): Promise<PurchaseRecord[]>;
  getById(id: string): Promise<PurchaseRecord | null>;
  recordPurchase(input: CreatePurchaseRecordInput): Promise<PurchaseRecord>;
}
