import { PermissionKey } from '@/lib/types';

export type NavIconName =
  | 'dashboard'
  | 'pharmacies'
  | 'inventory'
  | 'users'
  | 'website'
  | 'reports'
  | 'audit'
  | 'settings';

export interface NavLeafItem {
  id: string;
  label: string;
  href: string;
  icon: NavIconName;
  requiredPermissions: PermissionKey[];
  description?: string;
}

export interface NavGroupItem {
  id: string;
  label: string;
  icon: NavIconName;
  href?: string;
  requiredPermissions?: PermissionKey[];
  children?: NavLeafItem[];
}

/**
 * Pharmacy Owner sees strictly THREE navigation items:
 * 1. Dashboard
 * 2. Manage Medicines
 * 3. Settings
 */
export const PHARMACY_OWNER_NAVIGATION: NavGroupItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    href: '/admin',
    icon: 'dashboard',
    requiredPermissions: ['dashboard.view'],
  },
  {
    id: 'inventory',
    label: 'Manage Medicines',
    href: '/admin/inventory',
    icon: 'inventory',
    requiredPermissions: ['inventory.view'],
  },
  {
    id: 'settings',
    label: 'Settings',
    href: '/admin/settings',
    icon: 'settings',
    requiredPermissions: ['settings.manage'],
  },
];

/**
 * Super Admin platform-wide navigation.
 */
export const SIDEBAR_NAVIGATION: NavGroupItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    href: '/admin',
    icon: 'dashboard',
    requiredPermissions: ['dashboard.view'],
  },
  {
    id: 'pharmacies',
    label: 'Pharmacies / Stores',
    href: '/admin/pharmacies',
    icon: 'pharmacies',
    requiredPermissions: ['settings.manage'],
  },
  {
    id: 'inventory',
    label: 'Medicine Management',
    href: '/admin/inventory',
    icon: 'inventory',
    requiredPermissions: ['inventory.view'],
  },
  {
    id: 'users',
    label: 'Owners & Accounts',
    href: '/admin/users',
    icon: 'users',
    requiredPermissions: ['users.view'],
  },
  {
    id: 'website',
    label: 'Website Management',
    href: '/admin/website',
    icon: 'website',
    requiredPermissions: ['website.view'],
  },
  {
    id: 'reports',
    label: 'Reports & Analytics',
    href: '/admin/reports',
    icon: 'reports',
    requiredPermissions: ['audit.view'],
  },
  {
    id: 'audit',
    label: 'Activity Logs',
    href: '/admin/audit',
    icon: 'audit',
    requiredPermissions: ['audit.view'],
  },
  {
    id: 'settings',
    label: 'Platform Settings',
    href: '/admin/settings',
    icon: 'settings',
    requiredPermissions: ['settings.manage'],
  },
];

export const SUPER_ADMIN_ONLY_ROUTES = [
  '/admin/pharmacies',
  '/admin/users',
  '/admin/reports',
  '/admin/roles',
] as const;

export const ROUTE_PERMISSIONS: Array<{ path: string; permissions: PermissionKey[] }> = [
  { path: '/admin', permissions: ['dashboard.view'] },
  { path: '/admin/pharmacies', permissions: ['settings.manage'] },
  { path: '/admin/inventory', permissions: ['inventory.view'] },
  { path: '/admin/profile', permissions: ['profile.view'] },
  { path: '/admin/license', permissions: ['license.view'] },
  { path: '/admin/pharmacists', permissions: ['pharmacists.view'] },
  { path: '/admin/users', permissions: ['users.view'] },
  { path: '/admin/roles', permissions: ['roles.view'] },
  { path: '/admin/website', permissions: ['website.view'] },
  { path: '/admin/qr', permissions: ['website.view'] },
  { path: '/admin/reports', permissions: ['audit.view'] },
  { path: '/admin/audit', permissions: ['audit.view'] },
  { path: '/admin/settings', permissions: ['settings.manage'] },
];

export function isRouteActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  if (href === '/admin/website') {
    return (
      pathname === '/admin/website' ||
      pathname.startsWith('/admin/website/') ||
      pathname === '/admin/qr'
    );
  }
  if (href === '/admin/settings') {
    return pathname === '/admin/settings' || pathname.startsWith('/admin/settings/');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function findActiveGroupId(pathname: string): string | null {
  for (const group of SIDEBAR_NAVIGATION) {
    if (group.children?.some((child) => isRouteActive(pathname, child.href))) {
      return group.id;
    }
  }
  return null;
}
