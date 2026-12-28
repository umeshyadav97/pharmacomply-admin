import {
  CreateOwnerInput,
  UpdateUserInput,
  UserRepository,
} from '@/lib/repositories/interfaces/user-repository';
import { mapProfileRowToUser } from '@/lib/repositories/supabase/mappers';
import { createSupabase } from '@/lib/supabase';
import { UserAccount, UserStatus } from '@/lib/types';

/**
 * Supabase-backed UserRepository reading `public.profiles`.
 * NOTE: `profiles` does NOT have an `is_active` column — never select or filter on it.
 */
export class SupabaseUserRepository implements UserRepository {
  async listAll(): Promise<UserAccount[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load profiles from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapProfileRowToUser);
  }

  async listOwners(): Promise<UserAccount[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .eq('role', 'pharmacy_owner')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to load pharmacy owners from Supabase: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapProfileRowToUser);
  }

  async listByPharmacy(pharmacyId: string): Promise<UserAccount[]> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .eq('pharmacy_id', pharmacyId);

    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapProfileRowToUser);
  }

  async getById(id: string): Promise<UserAccount | null> {
    const supabase = createSupabase();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .eq('id', id)
      .maybeSingle<Record<string, unknown>>();

    if (error) throw new Error(error.message);
    return data ? mapProfileRowToUser(data) : null;
  }

  async getByEmail(_email: string): Promise<UserAccount | null> {
    return null;
  }

  async createOwner(_input: CreateOwnerInput): Promise<UserAccount> {
    throw new Error(
      'Creating new Supabase Auth owner accounts requires a trusted server-side route using auth.admin.createUser (next milestone).',
    );
  }

  async update(id: string, patch: UpdateUserInput): Promise<UserAccount> {
    const res = await fetch(`/api/admin/owners/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: patch.fullName,
        email: patch.email,
        pharmacyId: patch.pharmacyId,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(body.error || 'Unable to update owner account.');
    const refreshed = await this.getById(id);
    if (!refreshed) throw new Error('Owner profile not found after update.');
    return refreshed;
  }

  async setStatus(id: string, status: UserStatus): Promise<UserAccount> {
    const res = await fetch(`/api/admin/owners/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: status === 'active' ? 'active' : 'suspended' }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(body.error || 'Unable to update owner status.');
    const refreshed = await this.getById(id);
    if (!refreshed) throw new Error('Owner profile not found.');
    return { ...refreshed, status };
  }
}
