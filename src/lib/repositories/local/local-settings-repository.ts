import { SettingsRepository } from '@/lib/repositories/interfaces/settings-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { AccountPreferences, PharmacyPreferences, StoredSettings } from '@/lib/types';

const DEFAULT_BASE_URL = 'https://pharmacomply.example/p';

function defaultPharmacyPrefs(pharmacyId: string): PharmacyPreferences {
  return {
    pharmacyId,
    timezone: 'Asia/Kolkata',
    defaultUnit: 'strips',
    lowStockThreshold: 20,
    notificationEmail: '',
    emailLowStockAlerts: true,
    emailLicenseExpiryAlerts: true,
    emailTeamActivityAlerts: false,
    publicContactPhoneVisible: true,
    publicContactEmailVisible: true,
    updatedAt: new Date().toISOString(),
  };
}

function defaultAccountPrefs(): AccountPreferences {
  return {
    compactTables: false,
    sessionTimeoutMinutes: 120,
    sidebarExpandedGroups: ['pharmacy-operations', 'team-access', 'public-website'],
    sidebarCollapsed: false,
    updatedAt: new Date().toISOString(),
  };
}

export class LocalSettingsRepository implements SettingsRepository {
  private readAll(): StoredSettings {
    return (
      storageAdapter.get<StoredSettings>(STORAGE_KEYS.settings) ?? {
        pharmacyPreferences: {},
        accountPreferences: {},
        defaultSiteBaseUrl: DEFAULT_BASE_URL,
        updatedAt: new Date().toISOString(),
      }
    );
  }

  private writeAll(settings: StoredSettings): void {
    storageAdapter.set(STORAGE_KEYS.settings, {
      ...settings,
      updatedAt: new Date().toISOString(),
    });
  }

  async getAll(): Promise<StoredSettings> {
    return this.readAll();
  }

  async getPharmacyPreferences(pharmacyId: string): Promise<PharmacyPreferences> {
    const all = this.readAll();
    return all.pharmacyPreferences[pharmacyId] ?? defaultPharmacyPrefs(pharmacyId);
  }

  async updatePharmacyPreferences(
    pharmacyId: string,
    patch: Partial<Omit<PharmacyPreferences, 'pharmacyId' | 'updatedAt'>>,
  ): Promise<PharmacyPreferences> {
    const all = this.readAll();
    const current = all.pharmacyPreferences[pharmacyId] ?? defaultPharmacyPrefs(pharmacyId);
    const updated: PharmacyPreferences = {
      ...current,
      ...patch,
      pharmacyId,
      updatedAt: new Date().toISOString(),
    };
    all.pharmacyPreferences[pharmacyId] = updated;
    this.writeAll(all);
    return updated;
  }

  async getAccountPreferences(userId: string): Promise<AccountPreferences> {
    const all = this.readAll();
    return all.accountPreferences[userId] ?? defaultAccountPrefs();
  }

  async updateAccountPreferences(
    userId: string,
    patch: Partial<Omit<AccountPreferences, 'updatedAt'>>,
  ): Promise<AccountPreferences> {
    const all = this.readAll();
    const current = all.accountPreferences[userId] ?? defaultAccountPrefs();
    const updated: AccountPreferences = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    all.accountPreferences[userId] = updated;
    this.writeAll(all);
    return updated;
  }

  async getDefaultSiteBaseUrl(): Promise<string> {
    return this.readAll().defaultSiteBaseUrl || DEFAULT_BASE_URL;
  }

  async updateDefaultSiteBaseUrl(url: string): Promise<string> {
    const all = this.readAll();
    const trimmed = url.trim().replace(/\/+$/, '') || DEFAULT_BASE_URL;
    all.defaultSiteBaseUrl = trimmed;
    this.writeAll(all);
    return trimmed;
  }
}
