export const STORAGE_SCHEMA_VERSION = 1;

export const STORAGE_KEYS = {
  meta: 'pharmacomply:meta',
  auth: 'pharmacomply:auth',
  credentials: 'pharmacomply:credentials',
  pharmacies: 'pharmacomply:pharmacies',
  drugLicenses: 'pharmacomply:drug_licenses',
  medicines: 'pharmacomply:medicines',
  medicineBatches: 'pharmacomply:medicine_batches',
  purchaseRecords: 'pharmacomply:purchase_records',
  pharmacists: 'pharmacomply:pharmacists',
  users: 'pharmacomply:users',
  roles: 'pharmacomply:roles',
  audit: 'pharmacomply:audit',
  settings: 'pharmacomply:settings',
  ui: 'pharmacomply:ui',
} as const;

export type StorageKeyName = keyof typeof STORAGE_KEYS;

export interface StorageMeta {
  schemaVersion: number;
  seededAt: string;
  lastResetAt?: string;
  appliedMigrations?: string[];
}

/**
 * Storage abstraction to isolate browser persistence from repositories and UI.
 * In production, replace local repositories with Supabase repositories rather than
 * persisting business data in localStorage.
 */
export interface StorageAdapter {
  readonly isAvailable: boolean;
  get<T>(key: string): T | null;
  set<T>(key: string, value: T): boolean;
  remove(key: string): void;
  clearByPrefix(prefix: string): void;
}
