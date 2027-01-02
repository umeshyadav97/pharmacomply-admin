import { DocumentAttachment, DrugLicenseRecord } from '@/lib/types';

export interface CreateDrugLicenseInput {
  pharmacyId: string;
  licenseNumber: string;
  licenseType: string;
  holderName?: string;
  issuingAuthority: string;
  issueDate: string;
  expiryDate: string;
  licensedPremises?: string;
  documentPath?: string | null;
  document?: DocumentAttachment | null;
  notes?: string;
}

export type UpdateDrugLicenseInput = Partial<Omit<CreateDrugLicenseInput, 'pharmacyId'>>;

export interface DrugLicenseRepository {
  listByPharmacy(pharmacyId: string): Promise<DrugLicenseRecord[]>;
  getById(id: string): Promise<DrugLicenseRecord | null>;
  create(input: CreateDrugLicenseInput, expectedPharmacyId?: string): Promise<DrugLicenseRecord>;
  update(
    id: string,
    patch: UpdateDrugLicenseInput,
    expectedPharmacyId?: string,
  ): Promise<DrugLicenseRecord>;
  delete(id: string, expectedPharmacyId?: string): Promise<void>;
}
