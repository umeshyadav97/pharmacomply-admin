import { DocumentAttachment, Pharmacist, PharmacistStatus } from '@/lib/types';

export interface CreatePharmacistInput {
  pharmacyId: string;
  fullName: string;
  registrationNumber: string;
  qualification: string;
  phone: string;
  email: string;
  registrationValidUntil: string;
  isPrimary?: boolean;
  photoPath?: string | null;
  certificatePath?: string | null;
  photo?: DocumentAttachment | null;
  document?: DocumentAttachment | null;
}

export type UpdatePharmacistInput = Partial<Omit<CreatePharmacistInput, 'pharmacyId'>> & {
  status?: PharmacistStatus;
};

export interface PharmacistRepository {
  listByPharmacy(pharmacyId: string): Promise<Pharmacist[]>;
  getById(id: string): Promise<Pharmacist | null>;
  create(input: CreatePharmacistInput): Promise<Pharmacist>;
  update(id: string, patch: UpdatePharmacistInput, expectedPharmacyId?: string): Promise<Pharmacist>;
  setStatus(id: string, status: PharmacistStatus, expectedPharmacyId?: string): Promise<Pharmacist>;
  delete(id: string, expectedPharmacyId?: string): Promise<void>;
}
