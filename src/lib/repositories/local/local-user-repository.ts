import {
  CreateOwnerInput,
  UpdateUserInput,
  UserRepository,
} from '@/lib/repositories/interfaces/user-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { UserAccount, UserStatus } from '@/lib/types';
import { generateId } from '@/lib/utils';

export class LocalUserRepository implements UserRepository {
  private readAll(): UserAccount[] {
    return storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
  }

  private writeAll(items: UserAccount[]): void {
    storageAdapter.set(STORAGE_KEYS.users, items);
  }

  async listAll(): Promise<UserAccount[]> {
    return [...this.readAll()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async listOwners(): Promise<UserAccount[]> {
    return this.readAll()
      .filter((u) => u.roleId === 'pharmacy_owner')
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async listByPharmacy(pharmacyId: string): Promise<UserAccount[]> {
    return this.readAll()
      .filter((u) => u.pharmacyId === pharmacyId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async getById(id: string): Promise<UserAccount | null> {
    return this.readAll().find((u) => u.id === id) ?? null;
  }

  async getByEmail(email: string): Promise<UserAccount | null> {
    return this.readAll().find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null;
  }

  async createOwner(input: CreateOwnerInput): Promise<UserAccount> {
    const items = this.readAll();
    const normalizedEmail = input.email.trim().toLowerCase();
    if (items.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('An account with this email address already exists.');
    }
    if (!input.pharmacyId) {
      throw new Error('A registered pharmacy must be selected before creating an owner account.');
    }
    if (
      items.some(
        (u) =>
          u.roleId === 'pharmacy_owner' &&
          u.status === 'active' &&
          u.pharmacyId === input.pharmacyId,
      )
    ) {
      throw new Error('This pharmacy already has an active owner account assigned.');
    }
    const now = new Date().toISOString();
    const owner: UserAccount = {
      id: generateId('usr'),
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      roleId: 'pharmacy_owner',
      pharmacyId: input.pharmacyId,
      phone: input.phone?.trim() || undefined,
      jobTitle: input.jobTitle?.trim() || 'Pharmacy Owner',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.writeAll([owner, ...items]);
    return owner;
  }

  async update(id: string, patch: UpdateUserInput): Promise<UserAccount> {
    const items = this.readAll();
    const index = items.findIndex((u) => u.id === id);
    if (index === -1) throw new Error('Account not found.');

    const current = items[index];
    if (
      patch.email &&
      items.some((u) => u.id !== id && u.email.toLowerCase() === patch.email!.toLowerCase())
    ) {
      throw new Error('Another account already uses this email address.');
    }

    // Protect fixed two-role constraint: super_admin stays platform-wide; owner stays pharmacy-bound.
    const nextRole = current.id === 'usr-super-01' ? 'super_admin' : current.roleId;
    const nextPharmacyId =
      nextRole === 'super_admin'
        ? null
        : patch.pharmacyId !== undefined
          ? patch.pharmacyId
          : current.pharmacyId;
    const nextStatus = patch.status ?? current.status;

    if (nextRole === 'pharmacy_owner' && !nextPharmacyId) {
      throw new Error('Pharmacy owner accounts must stay assigned to a pharmacy.');
    }
    if (
      nextRole === 'pharmacy_owner' &&
      nextStatus === 'active' &&
      nextPharmacyId &&
      items.some(
        (u) =>
          u.id !== id &&
          u.roleId === 'pharmacy_owner' &&
          u.status === 'active' &&
          u.pharmacyId === nextPharmacyId,
      )
    ) {
      throw new Error('The selected pharmacy already has another active owner account.');
    }

    const updated: UserAccount = {
      ...current,
      ...patch,
      email: patch.email ? patch.email.trim().toLowerCase() : current.email,
      roleId: nextRole,
      pharmacyId: nextPharmacyId,
      updatedAt: new Date().toISOString(),
    };
    items[index] = updated;
    this.writeAll(items);
    return updated;
  }

  async setStatus(id: string, status: UserStatus): Promise<UserAccount> {
    return this.update(id, { status });
  }
}
