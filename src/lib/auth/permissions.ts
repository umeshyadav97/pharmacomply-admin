import {
  NavGroupItem,
  NavLeafItem,
  PHARMACY_OWNER_NAVIGATION,
  SIDEBAR_NAVIGATION,
} from '@/lib/config/navigation';
import { PermissionKey, Role, SystemRoleId, UserAccount } from '@/lib/types';

export function getUserPermissions(
  user: Pick<UserAccount, 'roleId'> | null | undefined,
  roles: Role[],
  overrideRoleId?: SystemRoleId | null,
): PermissionKey[] {
  if (!user) return [];
  const effectiveRoleId = overrideRoleId ?? user.roleId;
  const role = roles.find((r) => r.id === effectiveRoleId);
  if (!role) return [];
  return role.permissions;
}

export function hasPermission(
  permissions: PermissionKey[],
  required: PermissionKey,
): boolean {
  return permissions.includes(required);
}

export function hasAnyPermission(
  permissions: PermissionKey[],
  required: PermissionKey[],
): boolean {
  if (!required.length) return true;
  return required.some((perm) => permissions.includes(perm));
}

export function hasAllPermissions(
  permissions: PermissionKey[],
  required: PermissionKey[],
): boolean {
  if (!required.length) return true;
  return required.every((perm) => permissions.includes(perm));
}

export function getVisibleNavigation(
  permissions: PermissionKey[],
  roleId?: SystemRoleId | null,
  navigation?: NavGroupItem[],
): NavGroupItem[] {
  const source =
    navigation ??
    (roleId === 'pharmacy_owner' ? PHARMACY_OWNER_NAVIGATION : SIDEBAR_NAVIGATION);

  const result: NavGroupItem[] = [];

  for (const item of source) {
    if (item.children && item.children.length > 0) {
      const visibleChildren: NavLeafItem[] = item.children.filter((child) =>
        hasAllPermissions(permissions, child.requiredPermissions),
      );
      if (visibleChildren.length > 0) {
        result.push({
          ...item,
          children: visibleChildren,
        });
      }
      continue;
    }

    const req = item.requiredPermissions ?? [];
    if (hasAllPermissions(permissions, req)) {
      result.push(item);
    }
  }

  return result;
}

export function isSuperAdminRole(roleId: string | null | undefined, roles: Role[]): boolean {
  if (!roleId) return false;
  const role = roles.find((r) => r.id === roleId);
  return Boolean(role?.isPlatformWide || roleId === 'super_admin');
}

export function canAccessPharmacy(
  user: Pick<UserAccount, 'roleId' | 'pharmacyId'> | null | undefined,
  pharmacyId: string,
  roles: Role[],
): boolean {
  if (!user) return false;
  if (isSuperAdminRole(user.roleId, roles)) return true;
  return user.pharmacyId === pharmacyId;
}

export function resolveAccessiblePharmacyId(
  user: Pick<UserAccount, 'roleId' | 'pharmacyId'> | null | undefined,
  requestedPharmacyId: string | null | undefined,
  roles: Role[],
  availablePharmacyIds: string[],
): string | null {
  if (!user) return null;
  if (isSuperAdminRole(user.roleId, roles)) {
    if (requestedPharmacyId && availablePharmacyIds.includes(requestedPharmacyId)) {
      return requestedPharmacyId;
    }
    return availablePharmacyIds[0] ?? null;
  }
  // Tenant-bound roles can NEVER switch outside their assigned pharmacy.
  if (user.pharmacyId && availablePharmacyIds.includes(user.pharmacyId)) {
    return user.pharmacyId;
  }
  return user.pharmacyId;
}

/**
 * Reusable tenant isolation guard for services and repositories.
 * Throws if a pharmacy_owner attempts to read or modify another pharmacyId.
 */
export function assertPharmacyAccess(params: {
  actorRoleId: SystemRoleId;
  actorPharmacyId: string | null;
  targetPharmacyId: string;
}): void {
  if (params.actorRoleId === 'super_admin') return;
  if (!params.actorPharmacyId || params.actorPharmacyId !== params.targetPharmacyId) {
    throw new Error('Unauthorized: you can only access records for your assigned pharmacy.');
  }
}
