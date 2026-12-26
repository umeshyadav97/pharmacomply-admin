'use client';

import { Lock, Shield, Users } from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { Badge, Card, Title } from '@/components/ui';
import { ALL_PERMISSIONS } from '@/lib/config/roles';

function RolesOverviewContent() {
  const { roles } = useWorkspace();

  return (
    <>
      <Title
        eyebrow="Access Model"
        title="Platform roles"
        desc="PharmaComply uses a fixed two-role structure: Super Admin and Pharmacy Owner. Staff roles and custom permissions are not enabled."
      />

      <div className="grid gap-5 lg:grid-cols-2">
        {roles.map((role) => (
          <Card key={role.id} className="space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#eaf1ed] pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <Shield size={18} className="text-brand-600" />
                  <h2 className="text-lg font-bold text-[#123b33]">{role.name}</h2>
                </div>
                <p className="mt-1 text-xs leading-5 text-slate-500">{role.description}</p>
              </div>
              <Badge tone={role.isPlatformWide ? 'teal' : 'slate'}>
                <Lock size={11} /> Fixed
              </Badge>
            </div>

            <div className="text-xs font-semibold text-brand-700">
              {role.permissions.length} of {ALL_PERMISSIONS.length} capabilities enabled
            </div>

            <ul className="grid gap-2 sm:grid-cols-2">
              {ALL_PERMISSIONS.filter((p) => role.permissions.includes(p.key)).map((perm) => (
                <li
                  key={perm.key}
                  className="rounded-xl border border-[#e7eeeb] bg-[#f8fbf9] px-3 py-2 text-xs"
                >
                  <div className="font-semibold text-[#123b33]">{perm.label}</div>
                  <code className="text-[10px] text-slate-400">{perm.key}</code>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <Card className="mt-6 flex items-start gap-3 bg-[#f7faf8]">
        <Users size={18} className="mt-0.5 shrink-0 text-brand-600" />
        <div className="text-xs leading-5 text-slate-600">
          <strong className="text-[#123b33]">Shared owner credentials note:</strong> A pharmacy
          owner may voluntarily share their login credentials with trusted shop staff. Anyone
          signing in with that owner account receives the same access and activity log attribution.
          Separate accounts can be introduced later if individual accountability becomes necessary.
        </div>
      </Card>
    </>
  );
}

export default function RolesPage() {
  return (
    <PermissionGuard superAdminOnly>
      <RolesOverviewContent />
    </PermissionGuard>
  );
}
