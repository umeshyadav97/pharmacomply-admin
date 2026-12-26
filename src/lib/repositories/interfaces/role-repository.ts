import { PermissionKey, Role } from '@/lib/types';

export interface UpdateRoleInput {
  description?: string;
  permissions?: PermissionKey[];
}

/**
 * Fixed two-role model (super_admin, pharmacy_owner).
 * Custom roles and staff roles are intentionally unsupported.
 */
export interface RoleRepository {
  list(): Promise<Role[]>;
  getById(id: string): Promise<Role | null>;
  update(id: string, patch: UpdateRoleInput): Promise<Role>;
}
