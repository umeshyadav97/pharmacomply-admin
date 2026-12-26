import { PermissionKey } from '@/lib/types';

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: string;
}

export const ALL_PERMISSIONS: PermissionMeta[] = [
  {
    key: 'dashboard.view',
    label: 'View dashboard',
    description: 'Access the role-aware overview dashboard and operational alerts.',
    group: 'Dashboard',
  },
  {
    key: 'inventory.view',
    label: 'View inventory',
    description: 'Browse medicine catalogue, search stock, and export CSV lists.',
    group: 'Medicine Inventory',
  },
  {
    key: 'inventory.create',
    label: 'Add medicines',
    description: 'Create new medicine records in the assigned pharmacy.',
    group: 'Medicine Inventory',
  },
  {
    key: 'inventory.update',
    label: 'Update stock & medicines',
    description: 'Edit medicine details, stock levels, thresholds, and public visibility.',
    group: 'Medicine Inventory',
  },
  {
    key: 'inventory.delete',
    label: 'Delete medicines',
    description: 'Remove medicine records permanently from inventory.',
    group: 'Medicine Inventory',
  },
  {
    key: 'inventory.import',
    label: 'Import inventory CSV',
    description: 'Upload CSV files to preview, validate, and bulk-import medicines.',
    group: 'Medicine Inventory',
  },
  {
    key: 'inventory.export',
    label: 'Export inventory CSV',
    description: 'Download filtered or complete inventory lists as CSV.',
    group: 'Medicine Inventory',
  },
  {
    key: 'profile.view',
    label: 'View pharmacy profile',
    description: 'View pharmacy address, contact details, hours, and branding.',
    group: 'Pharmacy Profile',
  },
  {
    key: 'profile.update',
    label: 'Update pharmacy profile',
    description: 'Modify pharmacy profile details and upload profile imagery.',
    group: 'Pharmacy Profile',
  },
  {
    key: 'license.view',
    label: 'View drug licence',
    description: 'Inspect drug licence metadata, expiry dates, and attached documents.',
    group: 'Drug Licence',
  },
  {
    key: 'license.update',
    label: 'Update drug licence',
    description: 'Edit licence details and upload renewed licence documents.',
    group: 'Drug Licence',
  },
  {
    key: 'pharmacists.view',
    label: 'View pharmacists',
    description: 'View appointed pharmacists and registration validity.',
    group: 'Pharmacists',
  },
  {
    key: 'pharmacists.manage',
    label: 'Manage pharmacists',
    description: 'Add, edit, upload certificates, and deactivate pharmacist records.',
    group: 'Pharmacists',
  },
  {
    key: 'users.view',
    label: 'View team members',
    description: 'View users assigned to the workspace.',
    group: 'Team & Access',
  },
  {
    key: 'users.manage',
    label: 'Manage team members',
    description: 'Invite, edit, assign roles, deactivate, or revoke user access.',
    group: 'Team & Access',
  },
  {
    key: 'roles.view',
    label: 'View roles & permissions',
    description: 'View defined roles and their permission matrix.',
    group: 'Team & Access',
  },
  {
    key: 'roles.manage',
    label: 'Manage roles & permissions',
    description: 'Create custom roles and modify permission assignments.',
    group: 'Team & Access',
  },
  {
    key: 'website.view',
    label: 'View website & QR',
    description: 'View public profile URL, visibility state, and QR code.',
    group: 'Public Website',
  },
  {
    key: 'website.manage',
    label: 'Manage website & QR',
    description: 'Publish/unpublish public page and toggle public stock visibility.',
    group: 'Public Website',
  },
  {
    key: 'audit.view',
    label: 'View activity logs',
    description: 'Inspect recorded actions, actors, and before/after diffs.',
    group: 'Audit & Settings',
  },
  {
    key: 'settings.manage',
    label: 'Manage settings',
    description: 'Configure pharmacy defaults, thresholds, and notification settings.',
    group: 'Audit & Settings',
  },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = ALL_PERMISSIONS.map((p) => p.key);

export const PERMISSION_GROUPS: string[] = Array.from(
  new Set(ALL_PERMISSIONS.map((p) => p.group)),
);

export const PREVIEW_ROLE_IDS = ['super_admin', 'pharmacy_owner'] as const;

/**
 * Pharmacy Owner permissions for their assigned pharmacy only.
 * Explicitly excludes users.manage, roles.manage, and cross-pharmacy actions.
 */
export const PHARMACY_OWNER_DEFAULT_PERMISSIONS: PermissionKey[] = [
  'dashboard.view',
  'inventory.view',
  'inventory.create',
  'inventory.update',
  'inventory.delete',
  'inventory.import',
  'inventory.export',
  'profile.view',
  'profile.update',
  'license.view',
  'license.update',
  'pharmacists.view',
  'pharmacists.manage',
  'website.view',
  'website.manage',
  'audit.view',
  'settings.manage',
];
