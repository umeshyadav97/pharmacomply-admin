import { ALL_PERMISSION_KEYS } from '@/lib/config/roles';
import {
  RoleRepository,
  UpdateRoleInput,
} from '@/lib/repositories/interfaces/role-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { Role } from '@/lib/types';

export class LocalRoleRepository implements RoleRepository {
  private readAll(): Role[] {
    return storageAdapter.get<Role[]>(STORAGE_KEYS.roles) ?? [];
  }

  private writeAll(items: Role[]): void {
    storageAdapter.set(STORAGE_KEYS.roles, items);
  }

  async list(): Promise<Role[]> {
    return [...this.readAll()];
  }

  async getById(id: string): Promise<Role | null> {
    return this.readAll().find((r) => r.id === id) ?? null;
  }

  async update(id: string, patch: UpdateRoleInput): Promise<Role> {
    const items = this.readAll();
    const index = items.findIndex((r) => r.id === id);
    if (index === -1) throw new Error('Role not found.');

    const current = items[index];
    // Protect Super Admin from losing platform permissions.
    const nextPermissions =
      current.id === 'super_admin'
        ? [...ALL_PERMISSION_KEYS]
        : patch.permissions
          ? Array.from(new Set(patch.permissions.filter((p) => ALL_PERMISSION_KEYS.includes(p))))
          : current.permissions;

    const updated: Role = {
      ...current,
      description: patch.description ?? current.description,
      permissions: nextPermissions,
      updatedAt: new Date().toISOString(),
    };
    items[index] = updated;
    this.writeAll(items);
    return updated;
  }
}
