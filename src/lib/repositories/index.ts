import {
  createSeedAuditLogs,
  createSeedMedicines,
  createSeedPharmacies,
  createSeedPharmacists,
  createSeedRoles,
  createSeedSettings,
  createSeedUsers,
} from '@/lib/demo/seed-data';
import { AuditRepository } from '@/lib/repositories/interfaces/audit-repository';
import { BatchRepository } from '@/lib/repositories/interfaces/batch-repository';
import { DrugLicenseRepository } from '@/lib/repositories/interfaces/license-repository';
import { MedicineRepository } from '@/lib/repositories/interfaces/medicine-repository';
import { PharmacistRepository } from '@/lib/repositories/interfaces/pharmacist-repository';
import { PharmacyRepository } from '@/lib/repositories/interfaces/pharmacy-repository';
import { RoleRepository } from '@/lib/repositories/interfaces/role-repository';
import { SettingsRepository } from '@/lib/repositories/interfaces/settings-repository';
import { UserRepository } from '@/lib/repositories/interfaces/user-repository';
import { LocalAuditRepository } from '@/lib/repositories/local/local-audit-repository';
import { LocalBatchRepository } from '@/lib/repositories/local/local-batch-repository';
import { LocalDrugLicenseRepository } from '@/lib/repositories/local/local-license-repository';
import { LocalMedicineRepository } from '@/lib/repositories/local/local-medicine-repository';
import { LocalPharmacistRepository } from '@/lib/repositories/local/local-pharmacist-repository';
import { LocalPharmacyRepository } from '@/lib/repositories/local/local-pharmacy-repository';
import { LocalRoleRepository } from '@/lib/repositories/local/local-role-repository';
import { LocalSettingsRepository } from '@/lib/repositories/local/local-settings-repository';
import { LocalUserRepository } from '@/lib/repositories/local/local-user-repository';
import { SupabaseDrugLicenseRepository } from '@/lib/repositories/supabase/supabase-license-repository';
import { SupabaseMedicineRepository } from '@/lib/repositories/supabase/supabase-medicine-repository';
import { SupabasePharmacyRepository } from '@/lib/repositories/supabase/supabase-pharmacy-repository';
import {
  SupabaseAuditRepository,
  SupabaseBatchRepository,
  SupabasePharmacistRepository,
  SupabaseRoleRepository,
  SupabaseSettingsRepository,
} from '@/lib/repositories/supabase/supabase-stage1-adapters';
import { SupabaseUserRepository } from '@/lib/repositories/supabase/supabase-user-repository';
import { isSupabaseMode } from '@/lib/supabase/config';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import {
  STORAGE_KEYS,
  STORAGE_SCHEMA_VERSION,
  StorageMeta,
} from '@/lib/storage/storage-adapter';
import {
  AuthSession,
  DrugLicenseRecord,
  Medicine,
  MedicineBatch,
  Pharmacy,
  UserAccount,
} from '@/lib/types';

export interface RepositoryContainer {
  pharmacies: PharmacyRepository;
  licenses: DrugLicenseRepository;
  medicines: MedicineRepository;
  batches: BatchRepository;
  pharmacists: PharmacistRepository;
  users: UserRepository;
  roles: RoleRepository;
  audit: AuditRepository;
  settings: SettingsRepository;
}

/**
 * Single composition root for repositories.
 * - When NEXT_PUBLIC_SUPABASE_URL & NEXT_PUBLIC_SUPABASE_ANON_KEY are configured
 *   (local dev, OpenNext preview, or Cloudflare Workers prod), strictly uses
 *   Supabase-backed repositories with ZERO localStorage business-data fallback.
 * - Local demo repositories are isolated strictly to offline dev when env vars are unset.
 */
function createRepositories(): RepositoryContainer {
  if (isSupabaseMode()) {
    return {
      pharmacies: new SupabasePharmacyRepository(),
      licenses: new SupabaseDrugLicenseRepository(),
      medicines: new SupabaseMedicineRepository(),
      batches: new SupabaseBatchRepository(),
      pharmacists: new SupabasePharmacistRepository(),
      users: new SupabaseUserRepository(),
      roles: new SupabaseRoleRepository(),
      audit: new SupabaseAuditRepository(),
      settings: new SupabaseSettingsRepository(),
    };
  }

  return {
    pharmacies: new LocalPharmacyRepository(),
    licenses: new LocalDrugLicenseRepository(),
    medicines: new LocalMedicineRepository(),
    batches: new LocalBatchRepository(),
    pharmacists: new LocalPharmacistRepository(),
    users: new LocalUserRepository(),
    roles: new LocalRoleRepository(),
    audit: new LocalAuditRepository(),
    settings: new LocalSettingsRepository(),
  };
}

export const repositories: RepositoryContainer = createRepositories();

/**
 * Idempotently seeds local demo data on first run or when storage is missing/corrupted.
 */
export function ensureDemoDataSeeded(): void {
  if (typeof window === 'undefined') return;

  const meta = storageAdapter.get<StorageMeta>(STORAGE_KEYS.meta);
  const needsFullSeed = !meta || meta.schemaVersion !== STORAGE_SCHEMA_VERSION;

  const now = new Date().toISOString();

  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.roles))) {
    storageAdapter.set(STORAGE_KEYS.roles, createSeedRoles());
  }
  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.pharmacies))) {
    storageAdapter.set(STORAGE_KEYS.pharmacies, createSeedPharmacies());
  }
  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.users))) {
    storageAdapter.set(STORAGE_KEYS.users, createSeedUsers());
  }
  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.medicines))) {
    const seedMeds = createSeedMedicines();
  storageAdapter.set(STORAGE_KEYS.medicines, seedMeds);
  storageAdapter.set<MedicineBatch[]>(
    STORAGE_KEYS.medicineBatches,
    seedMeds.map((m) => ({
      id: `bat-${m.id}`,
      medicineId: m.id,
      pharmacyId: m.pharmacyId,
      batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
      quantity: Math.max(0, Math.floor(m.stock)),
      unit: m.unit,
      expiryDate: m.expiryDate || '',
      lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold)),
      publicVisibility: m.isPublic,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    })),
  );
  }
  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.pharmacists))) {
    storageAdapter.set(STORAGE_KEYS.pharmacists, createSeedPharmacists());
  }
  if (needsFullSeed || !Array.isArray(storageAdapter.get(STORAGE_KEYS.audit))) {
    storageAdapter.set(STORAGE_KEYS.audit, createSeedAuditLogs());
  }
  if (needsFullSeed || !storageAdapter.get(STORAGE_KEYS.settings)) {
    storageAdapter.set(STORAGE_KEYS.settings, createSeedSettings());
  }

  const appliedMigrations = new Set(meta?.appliedMigrations ?? []);
  const twoRoleMigrationId = '2026-12-two-role-super-admin-and-owner';

  // Non-destructive migration to strictly TWO roles: super_admin and pharmacy_owner.
  // Preserves all existing pharmacies, medicines, pharmacists, audit logs, and settings.
  if (!appliedMigrations.has(twoRoleMigrationId)) {
    storageAdapter.set(STORAGE_KEYS.roles, createSeedRoles());

    const storedUsers = storageAdapter.get<Array<Record<string, unknown>>>(STORAGE_KEYS.users);
    if (Array.isArray(storedUsers)) {
      const migratedUsers: UserAccount[] = [];
      for (const raw of storedUsers) {
        const oldRole = String(raw.roleId ?? '');
        if (oldRole === 'super_admin') {
          migratedUsers.push({
            id: String(raw.id),
            fullName: String(raw.fullName ?? 'Platform Super Admin'),
            email: String(raw.email ?? '').toLowerCase(),
            roleId: 'super_admin',
            pharmacyId: null,
            status: raw.status === 'inactive' || raw.status === 'revoked' ? raw.status : 'active',
            phone: typeof raw.phone === 'string' ? raw.phone : undefined,
            jobTitle: typeof raw.jobTitle === 'string' ? raw.jobTitle : 'Platform Administrator',
            lastLoginAt: typeof raw.lastLoginAt === 'string' ? raw.lastLoginAt : undefined,
            createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
            updatedAt: now,
          });
        } else if (oldRole === 'pharmacy_admin' || oldRole === 'pharmacy_owner') {
          migratedUsers.push({
            id: String(raw.id),
            fullName: String(raw.fullName ?? 'Pharmacy Owner'),
            email: String(raw.email ?? '').toLowerCase(),
            roleId: 'pharmacy_owner',
            pharmacyId: typeof raw.pharmacyId === 'string' ? raw.pharmacyId : null,
            status: raw.status === 'inactive' || raw.status === 'revoked' ? raw.status : 'active',
            phone: typeof raw.phone === 'string' ? raw.phone : undefined,
            jobTitle: 'Pharmacy Owner',
            lastLoginAt: typeof raw.lastLoginAt === 'string' ? raw.lastLoginAt : undefined,
            createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
            updatedAt: now,
          });
        }
        // Legacy staff and inventory_manager accounts are removed cleanly.
      }
      storageAdapter.set(STORAGE_KEYS.users, migratedUsers);
    }

    // Update active session if it belonged to a migrated pharmacy_admin account.
    const existingSession = storageAdapter.get<Record<string, unknown>>(STORAGE_KEYS.auth);
    if (existingSession) {
      const sRole = String(existingSession.roleId ?? '');
      if (sRole === 'pharmacy_admin') {
        storageAdapter.set<AuthSession>(STORAGE_KEYS.auth, {
          ...(existingSession as unknown as AuthSession),
          roleId: 'pharmacy_owner',
        });
      } else if (sRole !== 'super_admin' && sRole !== 'pharmacy_owner') {
        storageAdapter.remove(STORAGE_KEYS.auth);
      }
    }

    appliedMigrations.add(twoRoleMigrationId);
  }

  // Backfill ownerId on existing pharmacies non-destructively (no records overwritten or cleared).
  const existingPharmacies = storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies);
  const currentUsers = storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
  if (Array.isArray(existingPharmacies)) {
    let pharmaciesDirty = false;
    const patchedPharmacies = existingPharmacies.map((p) => {
      if (p.ownerId === undefined) {
        const owner = currentUsers.find(
          (u) => u.roleId === 'pharmacy_owner' && u.pharmacyId === p.id,
        );
        pharmaciesDirty = true;
        return { ...p, ownerId: owner?.id ?? null };
      }
      return p;
    });
    if (pharmaciesDirty) {
      storageAdapter.set(STORAGE_KEYS.pharmacies, patchedPharmacies);
    }
  }

  // Non-destructive migration: split legacy flat Medicine records into independent MedicineBatch rows.
  // Never discards existing medicines or combines different batches into one expiry record.
  const storedMedicines = storageAdapter.get<Medicine[]>(STORAGE_KEYS.medicines) ?? [];
  const storedBatches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches);
  if (!Array.isArray(storedBatches)) {
    const migratedBatches: MedicineBatch[] = storedMedicines.map((m) => ({
      id: `bat-${m.id}`,
      medicineId: m.id,
      pharmacyId: m.pharmacyId,
      batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
      quantity: Math.max(0, Math.floor(m.stock ?? 0)),
      unit: m.unit || 'strips',
      expiryDate: m.expiryDate || '',
      lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold ?? 5)),
      publicVisibility: m.isPublic ?? true,
      createdAt: m.createdAt || now,
      updatedAt: m.updatedAt || now,
    }));
    storageAdapter.set(STORAGE_KEYS.medicineBatches, migratedBatches);
  } else {
    // Ensure any newly present medicine without batches gets one migrated batch record.
    const medIdsWithBatch = new Set(storedBatches.map((b) => b.medicineId));
    const missingBatches: MedicineBatch[] = storedMedicines
      .filter((m) => !medIdsWithBatch.has(m.id))
      .map((m) => ({
        id: `bat-${m.id}`,
        medicineId: m.id,
        pharmacyId: m.pharmacyId,
        batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
        quantity: Math.max(0, Math.floor(m.stock ?? 0)),
        unit: m.unit || 'strips',
        expiryDate: m.expiryDate || '',
        lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold ?? 5)),
        publicVisibility: m.isPublic ?? true,
        createdAt: m.createdAt || now,
        updatedAt: m.updatedAt || now,
      }));
    if (missingBatches.length > 0) {
      storageAdapter.set(STORAGE_KEYS.medicineBatches, [...storedBatches, ...missingBatches]);
    }
  }

  // Non-destructive migration: copy each pharmacy's single legacy licence into multi-licence table.
  const storedPharmaciesForLic = storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies) ?? [];
  const storedLicenses = storageAdapter.get<DrugLicenseRecord[]>(STORAGE_KEYS.drugLicenses);
  if (!Array.isArray(storedLicenses)) {
    const migrated: DrugLicenseRecord[] = storedPharmaciesForLic
      .filter((p) => Boolean(p.license?.licenseNumber?.trim()))
      .map((p) => ({
        id: `lic-${p.id}`,
        pharmacyId: p.id,
        licenseNumber: p.license.licenseNumber,
        licenseType: p.license.licenseType,
        issuingAuthority: p.license.issuingAuthority,
        issueDate: p.license.issueDate,
        expiryDate: p.license.expiryDate,
        licensedPremises: p.license.licensedPremises || `${p.address}, ${p.city}`,
        document: p.license.document ?? null,
        verifiedStatus: p.license.verifiedStatus,
        notes: p.license.notes ?? '',
        createdAt: p.createdAt || now,
        updatedAt: p.license.updatedAt || now,
      }));
    storageAdapter.set(STORAGE_KEYS.drugLicenses, migrated);
  }

  storageAdapter.set<StorageMeta>(STORAGE_KEYS.meta, {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    seededAt: meta?.seededAt ?? now,
    lastResetAt: meta?.lastResetAt,
    appliedMigrations: Array.from(appliedMigrations),
  });
}

/**
 * Resets all local PharmaComply demo records back to clean seed state.
 * Optionally preserves the current active login session so Super Admin isn't kicked out unexpectedly.
 */
export function resetDemoData(options: { preserveSession?: boolean } = {}): void {
  if (typeof window === 'undefined') return;

  const existingSession = options.preserveSession
    ? storageAdapter.get(STORAGE_KEYS.auth)
    : null;

  storageAdapter.clearByPrefix('pharmacomply:');

  const now = new Date().toISOString();
  storageAdapter.set(STORAGE_KEYS.roles, createSeedRoles());
  storageAdapter.set(STORAGE_KEYS.pharmacies, createSeedPharmacies());
  storageAdapter.set(STORAGE_KEYS.users, createSeedUsers());
  const seedMeds = createSeedMedicines();
  storageAdapter.set(STORAGE_KEYS.medicines, seedMeds);
  storageAdapter.set<MedicineBatch[]>(
    STORAGE_KEYS.medicineBatches,
    seedMeds.map((m) => ({
      id: `bat-${m.id}`,
      medicineId: m.id,
      pharmacyId: m.pharmacyId,
      batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
      quantity: Math.max(0, Math.floor(m.stock)),
      unit: m.unit,
      expiryDate: m.expiryDate || '',
      lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold)),
      publicVisibility: m.isPublic,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    })),
  );
  storageAdapter.set(STORAGE_KEYS.pharmacists, createSeedPharmacists());
  storageAdapter.set(STORAGE_KEYS.audit, createSeedAuditLogs());
  storageAdapter.set(STORAGE_KEYS.settings, createSeedSettings());
  // Backfill ownerId on existing pharmacies non-destructively (no records overwritten or cleared).
  const existingPharmacies = storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies);
  const currentUsers = storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
  if (Array.isArray(existingPharmacies)) {
    let pharmaciesDirty = false;
    const patchedPharmacies = existingPharmacies.map((p) => {
      if (p.ownerId === undefined) {
        const owner = currentUsers.find(
          (u) => u.roleId === 'pharmacy_owner' && u.pharmacyId === p.id,
        );
        pharmaciesDirty = true;
        return { ...p, ownerId: owner?.id ?? null };
      }
      return p;
    });
    if (pharmaciesDirty) {
      storageAdapter.set(STORAGE_KEYS.pharmacies, patchedPharmacies);
    }
  }

  // Non-destructive migration: split legacy flat Medicine records into independent MedicineBatch rows.
  // Never discards existing medicines or combines different batches into one expiry record.
  const storedMedicines = storageAdapter.get<Medicine[]>(STORAGE_KEYS.medicines) ?? [];
  const storedBatches = storageAdapter.get<MedicineBatch[]>(STORAGE_KEYS.medicineBatches);
  if (!Array.isArray(storedBatches)) {
    const migratedBatches: MedicineBatch[] = storedMedicines.map((m) => ({
      id: `bat-${m.id}`,
      medicineId: m.id,
      pharmacyId: m.pharmacyId,
      batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
      quantity: Math.max(0, Math.floor(m.stock ?? 0)),
      unit: m.unit || 'strips',
      expiryDate: m.expiryDate || '',
      lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold ?? 5)),
      publicVisibility: m.isPublic ?? true,
      createdAt: m.createdAt || now,
      updatedAt: m.updatedAt || now,
    }));
    storageAdapter.set(STORAGE_KEYS.medicineBatches, migratedBatches);
  } else {
    // Ensure any newly present medicine without batches gets one migrated batch record.
    const medIdsWithBatch = new Set(storedBatches.map((b) => b.medicineId));
    const missingBatches: MedicineBatch[] = storedMedicines
      .filter((m) => !medIdsWithBatch.has(m.id))
      .map((m) => ({
        id: `bat-${m.id}`,
        medicineId: m.id,
        pharmacyId: m.pharmacyId,
        batchNumber: m.batchNumber?.trim() || 'LEGACY-01',
        quantity: Math.max(0, Math.floor(m.stock ?? 0)),
        unit: m.unit || 'strips',
        expiryDate: m.expiryDate || '',
        lowStockThreshold: Math.max(0, Math.floor(m.lowStockThreshold ?? 5)),
        publicVisibility: m.isPublic ?? true,
        createdAt: m.createdAt || now,
        updatedAt: m.updatedAt || now,
      }));
    if (missingBatches.length > 0) {
      storageAdapter.set(STORAGE_KEYS.medicineBatches, [...storedBatches, ...missingBatches]);
    }
  }

  // Non-destructive migration: copy each pharmacy's single legacy licence into multi-licence table.
  const storedPharmaciesForLic = storageAdapter.get<Pharmacy[]>(STORAGE_KEYS.pharmacies) ?? [];
  const storedLicenses = storageAdapter.get<DrugLicenseRecord[]>(STORAGE_KEYS.drugLicenses);
  if (!Array.isArray(storedLicenses)) {
    const migrated: DrugLicenseRecord[] = storedPharmaciesForLic
      .filter((p) => Boolean(p.license?.licenseNumber?.trim()))
      .map((p) => ({
        id: `lic-${p.id}`,
        pharmacyId: p.id,
        licenseNumber: p.license.licenseNumber,
        licenseType: p.license.licenseType,
        issuingAuthority: p.license.issuingAuthority,
        issueDate: p.license.issueDate,
        expiryDate: p.license.expiryDate,
        licensedPremises: p.license.licensedPremises || `${p.address}, ${p.city}`,
        document: p.license.document ?? null,
        verifiedStatus: p.license.verifiedStatus,
        notes: p.license.notes ?? '',
        createdAt: p.createdAt || now,
        updatedAt: p.license.updatedAt || now,
      }));
    storageAdapter.set(STORAGE_KEYS.drugLicenses, migrated);
  }

  storageAdapter.set<StorageMeta>(STORAGE_KEYS.meta, {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    seededAt: now,
    lastResetAt: now,
  });

  if (existingSession) {
    storageAdapter.set(STORAGE_KEYS.auth, existingSession);
  }
}
