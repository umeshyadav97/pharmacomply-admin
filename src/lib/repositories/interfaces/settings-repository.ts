import { AccountPreferences, PharmacyPreferences, StoredSettings } from '@/lib/types';

export interface SettingsRepository {
  getAll(): Promise<StoredSettings>;
  getPharmacyPreferences(pharmacyId: string): Promise<PharmacyPreferences>;
  updatePharmacyPreferences(
    pharmacyId: string,
    patch: Partial<Omit<PharmacyPreferences, 'pharmacyId' | 'updatedAt'>>,
  ): Promise<PharmacyPreferences>;
  getAccountPreferences(userId: string): Promise<AccountPreferences>;
  updateAccountPreferences(
    userId: string,
    patch: Partial<Omit<AccountPreferences, 'updatedAt'>>,
  ): Promise<AccountPreferences>;
  getDefaultSiteBaseUrl(): Promise<string>;
  updateDefaultSiteBaseUrl(url: string): Promise<string>;
}
