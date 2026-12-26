import { SystemRoleId, UserAccount, UserStatus } from '@/lib/types';

export interface CreateOwnerInput {
  fullName: string;
  email: string;
  pharmacyId: string;
  phone?: string;
  jobTitle?: string;
}

export interface UpdateUserInput {
  fullName?: string;
  email?: string;
  roleId?: SystemRoleId;
  pharmacyId?: string | null;
  phone?: string;
  jobTitle?: string;
  status?: UserStatus;
}

export interface UserRepository {
  listAll(): Promise<UserAccount[]>;
  listOwners(): Promise<UserAccount[]>;
  listByPharmacy(pharmacyId: string): Promise<UserAccount[]>;
  getById(id: string): Promise<UserAccount | null>;
  getByEmail(email: string): Promise<UserAccount | null>;
  createOwner(input: CreateOwnerInput): Promise<UserAccount>;
  update(id: string, patch: UpdateUserInput): Promise<UserAccount>;
  setStatus(id: string, status: UserStatus): Promise<UserAccount>;
}
