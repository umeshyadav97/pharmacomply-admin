'use client';

import { useRouter } from 'next/navigation';
import { ReactNode } from 'react';
import { useWorkspace } from '@/components/auth-provider';
import { Btn, LoadingState, UnauthorizedScreen } from '@/components/ui';
import { PermissionKey } from '@/lib/types';

export function PermissionGuard({
  required = [],
  mode = 'all',
  superAdminOnly = false,
  children,
}: {
  required?: PermissionKey[];
  mode?: 'all' | 'any';
  superAdminOnly?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const {
    ready,
    canAll,
    canAny,
    effectiveRole,
    isRealSuperAdmin,
    isPreviewing,
    setPreviewRole,
  } = useWorkspace();

  if (!ready) return <LoadingState />;

  if (superAdminOnly && (!isRealSuperAdmin || effectiveRole?.id !== 'super_admin')) {
    return (
      <UnauthorizedScreen
        title="Super Admin access required"
        description={
          isPreviewing
            ? 'You are currently previewing as Pharmacy Owner, which cannot access platform administration screens.'
            : 'This page is restricted to platform Super Admin accounts. Pharmacy Owners can manage only their assigned pharmacy via Dashboard, Manage Medicines, and Settings.'
        }
        action={
          <>
            <Btn secondary onClick={() => router.push('/admin')}>
              Back to Dashboard
            </Btn>
            {isPreviewing && (
              <Btn onClick={() => setPreviewRole(null)}>Return to Super Admin</Btn>
            )}
          </>
        }
      />
    );
  }

  const allowed = mode === 'all' ? canAll(required) : canAny(required);
  if (!allowed) {
    return (
      <UnauthorizedScreen
        title="You do not have access to this page"
        description={`The active role (${effectiveRole?.name ?? 'Unknown'}) is missing required permissions (${required.join(', ')}).`}
        action={
          <>
            <Btn secondary onClick={() => router.push('/admin')}>
              Back to Dashboard
            </Btn>
            {isPreviewing && (
              <Btn onClick={() => setPreviewRole(null)}>Return to Super Admin</Btn>
            )}
          </>
        }
      />
    );
  }

  return <>{children}</>;
}
