import {
  CreatePharmacyInput,
  PharmacyActionContext,
  PharmacyRepository,
} from '@/lib/repositories/interfaces/pharmacy-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { DrugLicense, Pharmacy, WebsiteSettings } from '@/lib/types';
import { generateId, getLicenseStatus } from '@/lib/utils';
import { validatePharmacySlug } from '@/lib/validation/schemas';

function mapLicenseVerifiedStatus(
  expiryDate: string,
  previous: DrugLicense['verifiedStatus'],
): DrugLicense['verifiedStatus'] {
  const status = getLicenseStatus(expiryDate);
  if (status === 'expired') return 'expired';
  if (status === 'expiring_soon') return 'expiring_soon';
  return previous === 'expired' || previous === 'expiring_soon' ? 'pending' : previous;
}

export class LocalPharmacyRepository implements PharmacyRepository {
  private readAll(): Pharmacy[] {
    return storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies) ?? [];
  }

  private writeAll(items: Pharmacy[]): void {
    storageAdapter.set(STORAGE_KEYS.pharmacies, items);
  }

  async list(): Promise<Pharmacy[]> {
    return [...this.readAll()];
  }

  async getById(id: string): Promise<Pharmacy | null> {
    return this.readAll().find((p) => p.id === id) ?? null;
  }

  async getBySlug(slug: string): Promise<Pharmacy | null> {
    return this.readAll().find((p) => p.slug.toLowerCase() === slug.toLowerCase()) ?? null;
  }

  async create(input: CreatePharmacyInput, context?: PharmacyActionContext): Promise<Pharmacy> {
    if (context?.actorRoleId && context.actorRoleId !== 'super_admin') {
      throw new Error('Unauthorized: only Super Admin can create pharmacies.');
    }
    const items = this.readAll();
    const customId = input.id?.trim();
    if (customId && items.some((p) => p.id.toLowerCase() === customId.toLowerCase())) {
      throw new Error(`A pharmacy with ID "${customId}" already exists.`);
    }
    if (items.some((p) => p.slug.toLowerCase() === input.slug.toLowerCase())) {
      throw new Error('A pharmacy with that public slug already exists.');
    }
    const now = new Date().toISOString();
    const pharmacy: Pharmacy = {
      id:
        customId ||
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : generateId('ph')),
      name: input.name,
      slug: input.slug.toLowerCase(),
      pharmacyType: input.pharmacyType,
      ownerId: input.ownerId ?? null,
      address: input.address,
      city: input.city,
      state: input.state,
      phone: input.phone,
      email: input.email,
      openingHours: input.openingHours,
      about: input.about ?? '',
      profileImage: null,
      isActive: true,
      onboardingStatus: 'pending_review',
      license: {
        licenseNumber: '',
        licenseType: 'Retail Drug Licence (Form 20 & 21)',
        issueDate: '',
        expiryDate: '',
        issuingAuthority: '',
        document: null,
        verifiedStatus: 'pending',
        notes: '',
        updatedAt: now,
      },
      website: {
        publicUrlSlug: input.slug.toLowerCase(),
        isPublished: false,
        visibility: 'private',
        showMedicineStock: true,
        showQuantities: false,
        showLicenseBadge: true,
        showPharmacistInfo: true,
        qrHeadline: `Scan to check medicine availability at ${input.name}`,
        updatedAt: now,
      },
      createdAt: now,
      updatedAt: now,
    };
    this.writeAll([...items, pharmacy]);
    return pharmacy;
  }

  async updateProfile(
    id: string,
    patch: Partial<Omit<Pharmacy, 'id' | 'license' | 'website' | 'createdAt'>>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.expectedPharmacyId && id !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy.');
    }
    const items = this.readAll();
    const index = items.findIndex((p) => p.id === id);
    if (index === -1) throw new Error('Pharmacy not found.');

    const current = items[index];
    const requestedSlug = patch.slug?.trim().toLowerCase();
    if (
      requestedSlug &&
      requestedSlug !== current.slug.toLowerCase() &&
      context?.actorRoleId === 'pharmacy_owner'
    ) {
      throw new Error('Unauthorized: Pharmacy Owners cannot change their assigned public slug.');
    }

    if (
      requestedSlug &&
      items.some((p) => p.id !== id && p.slug.toLowerCase() === requestedSlug)
    ) {
      throw new Error('That public URL slug is already used by another pharmacy.');
    }

    const now = new Date().toISOString();
    const safeSlug =
      context?.actorRoleId === 'pharmacy_owner' ? current.slug : (requestedSlug ?? current.slug);
    const updated: Pharmacy = {
      ...current,
      ...patch,
      ownerId:
        context?.actorRoleId === 'pharmacy_owner'
          ? current.ownerId
          : patch.ownerId !== undefined
            ? patch.ownerId
            : current.ownerId,
      slug: safeSlug,
      website: { ...current.website, publicUrlSlug: safeSlug, updatedAt: now },
      updatedAt: now,
    };
    items[index] = updated;
    this.writeAll(items);
    return updated;
  }

  async updateLicense(
    id: string,
    patch: Partial<DrugLicense>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.expectedPharmacyId && id !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s drug licence.');
    }
    const items = this.readAll();
    const index = items.findIndex((p) => p.id === id);
    if (index === -1) throw new Error('Pharmacy not found.');

    const now = new Date().toISOString();
    const current = items[index];
    const nextExpiry = patch.expiryDate ?? current.license.expiryDate;
    const nextLicense: DrugLicense = {
      ...current.license,
      ...patch,
      verifiedStatus: patch.verifiedStatus
        ? patch.verifiedStatus
        : mapLicenseVerifiedStatus(nextExpiry, current.license.verifiedStatus),
      updatedAt: now,
    };
    const updated: Pharmacy = {
      ...current,
      license: nextLicense,
      updatedAt: now,
    };
    items[index] = updated;
    this.writeAll(items);
    return updated;
  }

  async updateWebsite(
    id: string,
    patch: Partial<WebsiteSettings>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.expectedPharmacyId && id !== context.expectedPharmacyId) {
      throw new Error('Unauthorized: cannot modify another pharmacy’s website settings.');
    }
    const items = this.readAll();
    const index = items.findIndex((p) => p.id === id);
    if (index === -1) throw new Error('Pharmacy not found.');

    const current = items[index];
    const requestedSlug = patch.publicUrlSlug?.trim().toLowerCase();
    if (
      requestedSlug &&
      requestedSlug !== current.slug.toLowerCase() &&
      context?.actorRoleId === 'pharmacy_owner'
    ) {
      throw new Error('Unauthorized: Pharmacy Owners cannot change their assigned public slug.');
    }
    if (requestedSlug) {
      const slugErr = validatePharmacySlug(requestedSlug);
      if (slugErr) throw new Error(slugErr);
    }
    if (
      requestedSlug &&
      items.some((p) => p.id !== id && p.slug.toLowerCase() === requestedSlug)
    ) {
      throw new Error('That public URL slug is already used by another pharmacy.');
    }

    const isHospitalEligible =
      current.pharmacyType === 'hospital' ||
      Boolean(current.requiresHospitalPriceDisclosure);
    const now = new Date().toISOString();
    const safeSlug =
      context?.actorRoleId === 'pharmacy_owner' ? current.slug : (requestedSlug ?? current.slug);
    const updated: Pharmacy = {
      ...current,
      slug: safeSlug,
      website: {
        ...current.website,
        ...patch,
        // Never allow retail pharmacies to enable hospital-specific price disclosures.
        showPtr: isHospitalEligible ? Boolean(patch.showPtr ?? current.website.showPtr) : false,
        showPtc: isHospitalEligible ? Boolean(patch.showPtc ?? current.website.showPtc) : false,
        showMrp: isHospitalEligible ? Boolean(patch.showMrp ?? current.website.showMrp) : false,
        publicUrlSlug: safeSlug,
        updatedAt: now,
      },
      updatedAt: now,
    };
    items[index] = updated;
    this.writeAll(items);
    return updated;
  }

  async setActive(
    id: string,
    isActive: boolean,
    onboardingStatus?: Pharmacy['onboardingStatus'],
    context?: PharmacyActionContext,
  ): Promise<Pharmacy> {
    if (context?.actorRoleId && context.actorRoleId !== 'super_admin') {
      throw new Error('Unauthorized: only Super Admin can activate or suspend pharmacies.');
    }
    return this.updateProfile(
      id,
      {
        isActive,
        onboardingStatus: onboardingStatus ?? (isActive ? 'active' : 'suspended'),
      },
      context,
    );
  }
}
