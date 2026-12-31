import { DrugLicense, Pharmacy, PharmacyType, SystemRoleId, WebsiteSettings } from '@/lib/types';
import { WebsiteUrlType } from '@/lib/validation/schemas';

export interface CreatePharmacyInput {
  id?: string; // Optional custom pharmacy ID assigned by Super Admin
  name: string;
  slug: string;
  websiteUrlType?: WebsiteUrlType;
  pharmacyType: PharmacyType;
  ownerId?: string | null;
  address: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  openingHours: string;
  about?: string;
}

export interface PharmacyActionContext {
  actorRoleId?: SystemRoleId;
  expectedPharmacyId?: string;
}

export interface PharmacyRepository {
  list(): Promise<Pharmacy[]>;
  getById(id: string): Promise<Pharmacy | null>;
  getBySlug(slug: string): Promise<Pharmacy | null>;
  create(input: CreatePharmacyInput, context?: PharmacyActionContext): Promise<Pharmacy>;
  updateProfile(
    id: string,
    patch: Partial<Omit<Pharmacy, 'id' | 'license' | 'website' | 'createdAt'>>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy>;
  updateLicense(
    id: string,
    patch: Partial<DrugLicense>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy>;
  updateWebsite(
    id: string,
    patch: Partial<WebsiteSettings>,
    context?: PharmacyActionContext,
  ): Promise<Pharmacy>;
  setActive(
    id: string,
    isActive: boolean,
    onboardingStatus?: Pharmacy['onboardingStatus'],
    context?: PharmacyActionContext,
  ): Promise<Pharmacy>;
}
