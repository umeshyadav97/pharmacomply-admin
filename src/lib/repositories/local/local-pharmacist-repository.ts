import {
  CreatePharmacistInput,
  PharmacistRepository,
  UpdatePharmacistInput,
} from '@/lib/repositories/interfaces/pharmacist-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { Pharmacist, PharmacistStatus } from '@/lib/types';
import { generateId } from '@/lib/utils';

export class LocalPharmacistRepository implements PharmacistRepository {
  private readAll(): Pharmacist[] {
    return storageAdapter.get<Pharmacist[]>(STORAGE_KEYS.pharmacists) ?? [];
  }

  private writeAll(items: Pharmacist[]): void {
    storageAdapter.set(STORAGE_KEYS.pharmacists, items);
  }

  async listByPharmacy(pharmacyId: string): Promise<Pharmacist[]> {
    return this.readAll()
      .filter((p) => p.pharmacyId === pharmacyId)
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  }

  async getById(id: string): Promise<Pharmacist | null> {
    return this.readAll().find((p) => p.id === id) ?? null;
  }

  async create(input: CreatePharmacistInput): Promise<Pharmacist> {
    let items = this.readAll();
    const now = new Date().toISOString();
    const record: Pharmacist = {
      id: generateId('phm'),
      pharmacyId: input.pharmacyId,
      fullName: input.fullName,
      registrationNumber: input.registrationNumber,
      qualification: input.qualification,
      phone: input.phone,
      email: input.email,
      registrationValidUntil: input.registrationValidUntil,
      isPrimary: Boolean(input.isPrimary),
      status: 'active',
      photo: input.photo ?? null,
      document: input.document ?? null,
      createdAt: now,
      updatedAt: now,
    };

    if (record.isPrimary) {
      items = items.map((p) =>
        p.pharmacyId === input.pharmacyId ? { ...p, isPrimary: false } : p,
      );
    }

    this.writeAll([record, ...items]);
    return record;
  }

  async update(
    id: string,
    patch: UpdatePharmacistInput,
    expectedPharmacyId?: string,
  ): Promise<Pharmacist> {
    let items = this.readAll();
    const index = items.findIndex((p) => p.id === id);
    if (index === -1) throw new Error('Pharmacist record not found.');

    const current = items[index];
    if (expectedPharmacyId && current.pharmacyId !== expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s pharmacist record.');
    }

    const updated: Pharmacist = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    if (patch.isPrimary) {
      items = items.map((p) =>
        p.pharmacyId === current.pharmacyId && p.id !== id ? { ...p, isPrimary: false } : p,
      );
    }

    items[index] = updated;
    this.writeAll(items);
    return updated;
  }

  async setStatus(
    id: string,
    status: PharmacistStatus,
    expectedPharmacyId?: string,
  ): Promise<Pharmacist> {
    return this.update(id, { status }, expectedPharmacyId);
  }

  async delete(id: string, expectedPharmacyId?: string): Promise<void> {
    const items = this.readAll();
    const target = items.find((p) => p.id === id);
    if (!target) throw new Error('Pharmacist record not found.');
    if (expectedPharmacyId && target.pharmacyId !== expectedPharmacyId) {
      throw new Error('Unauthorized: cannot delete another pharmacy’s pharmacist record.');
    }
    this.writeAll(items.filter((p) => p.id !== id));
  }
}
