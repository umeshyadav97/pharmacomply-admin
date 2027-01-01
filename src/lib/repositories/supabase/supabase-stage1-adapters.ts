import {
  ALL_PERMISSION_KEYS,
  PHARMACY_OWNER_DEFAULT_PERMISSIONS,
} from '@/lib/config/roles';
import {
  AuditRepository,
  LogAuditInput,
} from '@/lib/repositories/interfaces/audit-repository';
import { BatchRepository } from '@/lib/repositories/interfaces/batch-repository';
import {
  CreatePharmacistInput,
  PharmacistRepository,
  UpdatePharmacistInput,
} from '@/lib/repositories/interfaces/pharmacist-repository';
import { RoleRepository, UpdateRoleInput } from '@/lib/repositories/interfaces/role-repository';
import { SettingsRepository } from '@/lib/repositories/interfaces/settings-repository';
import { PRODUCTION_PUBLIC_WEBSITE_URL } from '@/lib/config/platform';
import { getPharmacyImagePublicUrl } from '@/lib/supabase/storage';
import { createSupabase } from '@/lib/supabase';
import {
  AccountPreferences,
  AuditLog,
  MedicineBatch,
  Pharmacist,
  PharmacyPreferences,
  Role,
  StoredSettings,
} from '@/lib/types';

const STATIC_ROLES: Role[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    slug: 'super_admin',
    description:
      'Full platform access. Create and manage pharmacies, pharmacy owner accounts, unique slugs, and all records.',
    permissions: [...ALL_PERMISSION_KEYS],
    isSystem: true,
    isPlatformWide: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pharmacy_owner',
    name: 'Pharmacy Owner',
    slug: 'pharmacy_owner',
    description:
      'Assigned pharmacy access only. Manage medicines, stock, public visibility, pharmacy profile, drug licence, and pharmacist details.',
    permissions: [...PHARMACY_OWNER_DEFAULT_PERMISSIONS],
    isSystem: true,
    isPlatformWide: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export class SupabaseRoleRepository implements RoleRepository {
  async list(): Promise<Role[]> {
    return STATIC_ROLES;
  }

  async getById(id: string): Promise<Role | null> {
    return STATIC_ROLES.find((r) => r.id === id) ?? null;
  }

  async update(_id: string, _patch: UpdateRoleInput): Promise<Role> {
    throw new Error('Platform roles are fixed to super_admin and pharmacy_owner.');
  }
}

export class SupabasePharmacistRepository implements PharmacistRepository {
  private mapRow(row: Record<string, unknown>): Pharmacist {
    const now = new Date().toISOString();
    const rawDate = row.registration_valid_until;
    const validUntil =
      typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDate)
        ? rawDate.slice(0, 10)
        : '';
    const photoPath =
      typeof row.photo_path === 'string' && row.photo_path.trim()
        ? row.photo_path.trim()
        : null;
    const certificatePath =
      typeof row.certificate_path === 'string' && row.certificate_path.trim()
        ? row.certificate_path.trim()
        : null;
    return {
      id: String(row.id),
      pharmacyId: String(row.pharmacy_id),
      fullName: String(row.full_name ?? ''),
      registrationNumber: String(row.registration_number ?? ''),
      qualification: String(row.qualification ?? ''),
      phone: typeof row.phone === 'string' ? row.phone : '',
      email: typeof row.email === 'string' ? row.email : '',
      registrationValidUntil: validUntil,
      isPrimary: Boolean(row.is_primary),
      status: 'active',
      photoPath,
      photoUrl: getPharmacyImagePublicUrl(photoPath),
      certificatePath,
      photo: null,
      document: null,
      createdAt: typeof row.created_at === 'string' ? row.created_at : now,
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
    };
  }

  async listByPharmacy(pharmacyId: string): Promise<Pharmacist[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('pharmacists')
      .select('*')
      .eq('pharmacy_id', pharmacyId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      throw new Error(`Failed to load pharmacists from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => this.mapRow(row));
  }

  async getById(id: string): Promise<Pharmacist | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('pharmacists')
      .select('*')
      .eq('id', id)
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    return data ? this.mapRow(data) : null;
  }

  async create(input: CreatePharmacistInput): Promise<Pharmacist> {
    const res = await fetch('/api/admin/pharmacists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pharmacyId: input.pharmacyId,
        fullName: input.fullName,
        registrationNumber: input.registrationNumber,
        qualification: input.qualification,
        phone: input.phone,
        email: input.email,
        registrationValidUntil: input.registrationValidUntil,
        isPrimary: Boolean(input.isPrimary),
        ...(input.photoPath !== undefined ? { photoPath: input.photoPath } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      pharmacist?: Pharmacist;
      error?: string;
    };
    if (!res.ok || !body.pharmacist) {
      throw new Error(body.error || 'Unable to add pharmacist.');
    }
    return body.pharmacist;
  }

  async update(
    id: string,
    patch: UpdatePharmacistInput,
    _expectedPharmacyId?: string,
  ): Promise<Pharmacist> {
    const res = await fetch(`/api/admin/pharmacists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
        ...(patch.registrationNumber !== undefined
          ? { registrationNumber: patch.registrationNumber }
          : {}),
        ...(patch.qualification !== undefined ? { qualification: patch.qualification } : {}),
        ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
        ...(patch.email !== undefined ? { email: patch.email } : {}),
        ...(patch.registrationValidUntil !== undefined
          ? { registrationValidUntil: patch.registrationValidUntil }
          : {}),
        ...(patch.isPrimary !== undefined ? { isPrimary: patch.isPrimary } : {}),
        ...(patch.photoPath !== undefined ? { photoPath: patch.photoPath } : {}),
        ...(patch.certificatePath !== undefined ? { certificatePath: patch.certificatePath } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      pharmacist?: Pharmacist;
      error?: string;
    };
    if (!res.ok || !body.pharmacist) {
      throw new Error(body.error || 'Unable to update pharmacist.');
    }
    return body.pharmacist;
  }

  async setStatus(): Promise<Pharmacist> {
    throw new Error('Pharmacist active/inactive status column is not present in public.pharmacists.');
  }

  async delete(id: string, _expectedPharmacyId?: string): Promise<void> {
    const res = await fetch(`/api/admin/pharmacists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(body.error || 'Unable to remove pharmacist.');
    }
  }
}

export class SupabaseBatchRepository implements BatchRepository {
  async listByPharmacy(): Promise<MedicineBatch[]> {
    return [];
  }

  async listByMedicine(): Promise<MedicineBatch[]> {
    return [];
  }

  async getById(): Promise<MedicineBatch | null> {
    return null;
  }

  async create(): Promise<MedicineBatch> {
    throw new Error('Batch-level Supabase persistence is scheduled for the inventory stage.');
  }

  async update(): Promise<MedicineBatch> {
    throw new Error('Batch-level Supabase persistence is scheduled for the inventory stage.');
  }

  async delete(): Promise<void> {
    throw new Error('Batch-level Supabase persistence is scheduled for the inventory stage.');
  }
}

export class SupabaseAuditRepository implements AuditRepository {
  async listAll(): Promise<AuditLog[]> {
    const res = await fetch('/api/admin/audit?page=1&pageSize=50');
    if (!res.ok) return [];
    const body = (await res.json()) as { items?: AuditLog[] };
    return body.items ?? [];
  }

  async listByPharmacy(): Promise<AuditLog[]> {
    const res = await fetch('/api/admin/audit?page=1&pageSize=50');
    if (!res.ok) return [];
    const body = (await res.json()) as { items?: AuditLog[] };
    return body.items ?? [];
  }

  async log(input: LogAuditInput): Promise<AuditLog> {
    const now = new Date().toISOString();
    const record: AuditLog = {
      id: `audit-${Date.now()}`,
      pharmacyId: input.pharmacyId,
      actorId: input.actor.id,
      actorName: input.actor.name,
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      action: input.action,
      module: input.module,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      previousValue: input.previousValue ?? null,
      newValue: input.newValue ?? null,
      createdAt: now,
    };

    try {
      const res = await fetch('/api/admin/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pharmacyId: input.pharmacyId,
          module: input.module,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId,
          summary: input.summary,
          previousValue: input.previousValue ?? null,
          newValue: input.newValue ?? null,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        console.warn('[audit_logs] client event not recorded:', res.status, body.error ?? '');
      }
    } catch (err) {
      console.warn(
        '[audit_logs] client event request failed:',
        err instanceof Error ? err.message : 'network error',
      );
    }

    return record;
  }
}

const DEFAULT_PUBLIC_BASE_URL = PRODUCTION_PUBLIC_WEBSITE_URL;

export class SupabaseSettingsRepository implements SettingsRepository {
  private defaultPharmacyPrefs(pharmacyId: string): PharmacyPreferences {
    return {
      pharmacyId,
      timezone: 'Asia/Kolkata',
      defaultUnit: 'Strips',
      lowStockThreshold: 5,
      notificationEmail: '',
      emailLowStockAlerts: false,
      emailLicenseExpiryAlerts: false,
      emailTeamActivityAlerts: false,
      publicContactPhoneVisible: true,
      publicContactEmailVisible: true,
      updatedAt: new Date().toISOString(),
    };
  }

  private defaultAccountPrefs(): AccountPreferences {
    return {
      compactTables: false,
      sessionTimeoutMinutes: 60,
      sidebarExpandedGroups: ['pharmacy-operations', 'team-access', 'public-website'],
      sidebarCollapsed: false,
      updatedAt: new Date().toISOString(),
    };
  }

  async getAll(): Promise<StoredSettings> {
    return {
      pharmacyPreferences: {},
      accountPreferences: {},
      defaultSiteBaseUrl: DEFAULT_PUBLIC_BASE_URL,
      updatedAt: new Date().toISOString(),
    };
  }

  async getPharmacyPreferences(pharmacyId: string): Promise<PharmacyPreferences> {
    const defaults = this.defaultPharmacyPrefs(pharmacyId);
    const res = await fetch(
      `/api/admin/pharmacies/${encodeURIComponent(pharmacyId)}/preferences`,
      { cache: 'no-store' },
    );
    if (!res.ok) {
      return defaults;
    }
    const body = (await res.json().catch(() => ({}))) as {
      publicContactPhoneVisible?: boolean;
      publicContactEmailVisible?: boolean;
      updatedAt?: string;
    };
    return {
      ...defaults,
      publicContactPhoneVisible:
        typeof body.publicContactPhoneVisible === 'boolean'
          ? body.publicContactPhoneVisible
          : true,
      publicContactEmailVisible:
        typeof body.publicContactEmailVisible === 'boolean'
          ? body.publicContactEmailVisible
          : true,
      updatedAt: body.updatedAt ?? defaults.updatedAt,
    };
  }

  async updatePharmacyPreferences(
    pharmacyId: string,
    patch: Partial<Omit<PharmacyPreferences, 'pharmacyId' | 'updatedAt'>>,
  ): Promise<PharmacyPreferences> {
    const defaults = this.defaultPharmacyPrefs(pharmacyId);
    const res = await fetch(
      `/api/admin/pharmacies/${encodeURIComponent(pharmacyId)}/preferences`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicContactPhoneVisible:
            patch.publicContactPhoneVisible ?? defaults.publicContactPhoneVisible,
          publicContactEmailVisible:
            patch.publicContactEmailVisible ?? defaults.publicContactEmailVisible,
        }),
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      publicContactPhoneVisible?: boolean;
      publicContactEmailVisible?: boolean;
      updatedAt?: string;
    };
    if (!res.ok) {
      throw new Error(body.error || 'Unable to save pharmacy preferences.');
    }
    return {
      ...defaults,
      ...patch,
      publicContactPhoneVisible:
        typeof body.publicContactPhoneVisible === 'boolean'
          ? body.publicContactPhoneVisible
          : (patch.publicContactPhoneVisible ?? true),
      publicContactEmailVisible:
        typeof body.publicContactEmailVisible === 'boolean'
          ? body.publicContactEmailVisible
          : (patch.publicContactEmailVisible ?? true),
      updatedAt: body.updatedAt ?? new Date().toISOString(),
    };
  }

  async getAccountPreferences(): Promise<AccountPreferences> {
    return this.defaultAccountPrefs();
  }

  async updateAccountPreferences(
    _userId: string,
    patch: Partial<Omit<AccountPreferences, 'updatedAt'>>,
  ): Promise<AccountPreferences> {
    return {
      ...this.defaultAccountPrefs(),
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  }

  async getDefaultSiteBaseUrl(): Promise<string> {
    return DEFAULT_PUBLIC_BASE_URL;
  }

  async updateDefaultSiteBaseUrl(url: string): Promise<string> {
    return url;
  }
}
