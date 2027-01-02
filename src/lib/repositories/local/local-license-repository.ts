import {
  CreateDrugLicenseInput,
  DrugLicenseRepository,
  UpdateDrugLicenseInput,
} from '@/lib/repositories/interfaces/license-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { DrugLicenseRecord, Pharmacy } from '@/lib/types';
import { generateId, getLicenseStatus } from '@/lib/utils';

function deriveVerifiedStatus(expiryDate: string): DrugLicenseRecord['verifiedStatus'] {
  const status = getLicenseStatus(expiryDate);
  if (status === 'expired') return 'expired';
  if (status === 'expiring_soon') return 'expiring_soon';
  return 'pending';
}

function syncPrimaryPharmacyLicense(pharmacyId: string): void {
  const pharmacies = storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies) ?? [];
  const pIdx = pharmacies.findIndex((p) => p.id === pharmacyId);
  if (pIdx === -1) return;

  const licenses = (storageAdapter.get<DrugLicenseRecord[]>(STORAGE_KEYS.drugLicenses) ?? [])
    .filter((l) => l.pharmacyId === pharmacyId)
    .sort((a, b) => Date.parse(b.expiryDate || '0') - Date.parse(a.expiryDate || '0'));

  const primary = licenses[0];
  const now = new Date().toISOString();
  if (primary) {
    pharmacies[pIdx] = {
      ...pharmacies[pIdx],
      license: {
        licenseNumber: primary.licenseNumber,
        licenseType: primary.licenseType,
        holderName: primary.holderName,
        issueDate: primary.issueDate,
        expiryDate: primary.expiryDate,
        issuingAuthority: primary.issuingAuthority,
        licensedPremises: primary.licensedPremises,
        document: primary.document ?? null,
        verifiedStatus: primary.verifiedStatus,
        notes: primary.notes,
        updatedAt: primary.updatedAt,
      },
      updatedAt: now,
    };
  } else {
    pharmacies[pIdx] = {
      ...pharmacies[pIdx],
      license: {
        licenseNumber: '',
        licenseType: '',
        issueDate: '',
        expiryDate: '',
        issuingAuthority: '',
        licensedPremises: '',
        document: null,
        verifiedStatus: 'pending',
        notes: '',
        updatedAt: now,
      },
      updatedAt: now,
    };
  }
  storageAdapter.set(STORAGE_KEYS.pharmacies, pharmacies);
}

export class LocalDrugLicenseRepository implements DrugLicenseRepository {
  private readAll(): DrugLicenseRecord[] {
    return storageAdapter.get<DrugLicenseRecord[]>(STORAGE_KEYS.drugLicenses) ?? [];
  }

  private writeAll(items: DrugLicenseRecord[]): void {
    storageAdapter.set(STORAGE_KEYS.drugLicenses, items);
  }

  async listByPharmacy(pharmacyId: string): Promise<DrugLicenseRecord[]> {
    return this.readAll()
      .filter((l) => l.pharmacyId === pharmacyId)
      .sort((a, b) => Date.parse(a.expiryDate || '9999-12-31') - Date.parse(b.expiryDate || '9999-12-31'));
  }

  async getById(id: string): Promise<DrugLicenseRecord | null> {
    return this.readAll().find((l) => l.id === id) ?? null;
  }

  async create(
    input: CreateDrugLicenseInput,
    expectedPharmacyId?: string,
  ): Promise<DrugLicenseRecord> {
    if (expectedPharmacyId && input.pharmacyId !== expectedPharmacyId) {
      throw new Error('Unauthorized: cannot add a licence to another pharmacy.');
    }
    const items = this.readAll();
    const now = new Date().toISOString();
    const record: DrugLicenseRecord = {
      id: generateId('lic'),
      pharmacyId: input.pharmacyId,
      licenseNumber: input.licenseNumber.trim(),
      licenseType: input.licenseType.trim(),
      holderName: input.holderName?.trim() || undefined,
      issuingAuthority: input.issuingAuthority.trim(),
      issueDate: input.issueDate,
      expiryDate: input.expiryDate,
      licensedPremises: input.licensedPremises?.trim() || undefined,
      document: input.document ?? null,
      verifiedStatus: deriveVerifiedStatus(input.expiryDate),
      notes: input.notes?.trim() || '',
      createdAt: now,
      updatedAt: now,
    };
    this.writeAll([record, ...items]);
    syncPrimaryPharmacyLicense(input.pharmacyId);
    return record;
  }

  async update(
    id: string,
    patch: UpdateDrugLicenseInput,
    expectedPharmacyId?: string,
  ): Promise<DrugLicenseRecord> {
    const items = this.readAll();
    const idx = items.findIndex((l) => l.id === id);
    if (idx === -1) throw new Error('Drug licence record not found.');
    const current = items[idx];
    if (expectedPharmacyId && current.pharmacyId !== expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s drug licence.');
    }
    const nextExpiry = patch.expiryDate ?? current.expiryDate;
    const updated: DrugLicenseRecord = {
      ...current,
      ...patch,
      licenseNumber: patch.licenseNumber?.trim() ?? current.licenseNumber,
      licenseType: patch.licenseType?.trim() ?? current.licenseType,
      holderName:
        patch.holderName !== undefined
          ? patch.holderName.trim() || undefined
          : current.holderName,
      issuingAuthority: patch.issuingAuthority?.trim() ?? current.issuingAuthority,
      licensedPremises:
        patch.licensedPremises !== undefined
          ? patch.licensedPremises.trim() || undefined
          : current.licensedPremises,
      verifiedStatus: deriveVerifiedStatus(nextExpiry),
      updatedAt: new Date().toISOString(),
    };
    items[idx] = updated;
    this.writeAll(items);
    syncPrimaryPharmacyLicense(current.pharmacyId);
    return updated;
  }

  async delete(id: string, expectedPharmacyId?: string): Promise<void> {
    const items = this.readAll();
    const target = items.find((l) => l.id === id);
    if (!target) throw new Error('Drug licence record not found.');
    if (expectedPharmacyId && target.pharmacyId !== expectedPharmacyId) {
      throw new Error('Unauthorized: cannot delete another pharmacy’s drug licence.');
    }
    this.writeAll(items.filter((l) => l.id !== id));
    syncPrimaryPharmacyLicense(target.pharmacyId);
  }
}
