'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Plus,
  Search,
  Shield,
  Store,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { useToast } from '@/components/toast-provider';
import {
  Badge,
  Btn,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  Select,
  Title,
} from '@/components/ui';
import { authProvider } from '@/lib/auth/local-auth-provider';
import { repositories } from '@/lib/repositories';
import { UserAccount, UserStatus } from '@/lib/types';
import { diffObjects, formatDateTime, getInitials } from '@/lib/utils';
import { validateOwnerAccountInput } from '@/lib/validation/schemas';

interface OwnerFormState {
  fullName: string;
  email: string;
  pharmacyId: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

function PharmacyOwnersContent() {
  const toast = useToast();
  const {
    session,
    user: currentUser,
    pharmacies,
    isRealSuperAdmin,
    logAction,
    dataRevision,
  } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [owners, setOwners] = useState<UserAccount[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [form, setForm] = useState<OwnerFormState>({
    fullName: '',
    email: '',
    pharmacyId: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [resetTarget, setResetTarget] = useState<UserAccount | null>(null);
  const [resettingPw, setResettingPw] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [statusAction, setStatusAction] = useState<{
    target: UserAccount;
    nextStatus: UserStatus;
  } | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch('/api/admin/owners');
        const body = (await res.json().catch(() => ({}))) as {
          owners?: UserAccount[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Unable to load pharmacy owners.');
        }
        setOwners(body.owners ?? []);
      } else {
        setOwners(await repositories.users.listOwners());
      }
    } catch (err) {
      toast.error('Load failed', err instanceof Error ? err.message : 'Unable to load owners.');
    } finally {
      setLoading(false);
    }
  }, [session?.provider, toast]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return owners.filter((u) => {
      const pharmacy = pharmacies.find((p) => p.id === u.pharmacyId);
      const matchesQ =
        !q ||
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (pharmacy?.name ?? '').toLowerCase().includes(q) ||
        (pharmacy?.slug ?? '').toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || u.status === statusFilter;
      return matchesQ && matchesStatus;
    });
  }, [owners, pharmacies, search, statusFilter]);

  const activeOwnerByPharmacy = useMemo(() => {
    const map = new Map<string, UserAccount>();
    for (const o of owners) {
      if (o.status === 'active' && o.pharmacyId) {
        map.set(o.pharmacyId, o);
      }
    }
    return map;
  }, [owners]);

  const availablePharmaciesForCreate = useMemo(
    () => pharmacies.filter((p) => !activeOwnerByPharmacy.has(p.id)),
    [pharmacies, activeOwnerByPharmacy],
  );

  const openCreateOwner = () => {
    setEditing(null);
    setForm({
      fullName: '',
      email: '',
      pharmacyId: availablePharmaciesForCreate[0]?.id ?? '',
      phone: '',
      password: '',
      confirmPassword: '',
    });
    setErrors({});
    setShowPassword(false);
    setShowConfirmPassword(false);
    setModalOpen(true);
  };

  const openEditOwner = (owner: UserAccount) => {
    setEditing(owner);
    setForm({
      fullName: owner.fullName,
      email: owner.email,
      pharmacyId: owner.pharmacyId ?? '',
      phone: owner.phone ?? '',
      password: '',
      confirmPassword: '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleSaveOwner = async (e: FormEvent) => {
    e.preventDefault();
    if (!isRealSuperAdmin) return;

    const parsed = validateOwnerAccountInput(form, !editing);
    const nextErrors: Record<string, string> = parsed.success ? {} : { ...parsed.errors };

    if (!editing && form.confirmPassword !== form.password) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(nextErrors).length > 0 || !parsed.success) {
      setErrors(nextErrors);
      return;
    }

    const existingActiveOwner = activeOwnerByPharmacy.get(parsed.data.pharmacyId);
    const shouldCheckActiveConflict = !editing || editing.status === 'active';
    if (
      shouldCheckActiveConflict &&
      existingActiveOwner &&
      existingActiveOwner.id !== editing?.id
    ) {
      setErrors({
        pharmacyId: `This pharmacy already has an active owner (${existingActiveOwner.fullName}).`,
      });
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      if (editing) {
        if (session?.provider === 'supabase') {
          const response = await fetch(`/api/admin/owners/${encodeURIComponent(editing.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fullName: parsed.data.fullName,
              email: parsed.data.email,
              pharmacyId: parsed.data.pharmacyId,
              phone: parsed.data.phone,
            }),
          });
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          if (!response.ok) {
            throw new Error(payload.error || 'Failed to update owner account.');
          }
          toast.success('Owner account updated', parsed.data.fullName);
        } else {
          const updated = await repositories.users.update(editing.id, {
            fullName: parsed.data.fullName,
            email: parsed.data.email,
            pharmacyId: parsed.data.pharmacyId,
            phone: parsed.data.phone,
          });
          if (editing.pharmacyId && editing.pharmacyId !== updated.pharmacyId) {
            const prevPharmacy = pharmacies.find((p) => p.id === editing.pharmacyId);
            if (prevPharmacy?.ownerId === editing.id) {
              await repositories.pharmacies.updateProfile(
                editing.pharmacyId,
                { ownerId: null },
                { actorRoleId: 'super_admin' },
              );
            }
          }
          if (updated.pharmacyId) {
            await repositories.pharmacies.updateProfile(
              updated.pharmacyId,
              { ownerId: updated.id },
              { actorRoleId: 'super_admin' },
            );
          }
          await authProvider.syncCredentialEmail(updated.id, updated.email);
          const diff = diffObjects(
            editing as unknown as Record<string, unknown>,
            updated as unknown as Record<string, unknown>,
          );
          await logAction({
            pharmacyId: updated.pharmacyId,
            action: 'owner.updated',
            module: 'users',
            entityType: 'user',
            entityId: updated.id,
            summary: `Updated pharmacy owner "${updated.fullName}" (${updated.email}).`,
            previousValue: diff?.previousValue ?? null,
            newValue: diff?.newValue ?? null,
          });
          toast.success('Owner account updated', updated.fullName);
        }
      } else if (session?.provider === 'supabase') {
        const response = await fetch('/api/admin/owners', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: parsed.data.fullName,
            email: parsed.data.email,
            phone: parsed.data.phone ?? '',
            pharmacyId: parsed.data.pharmacyId,
            password: form.password,
            confirmPassword: form.confirmPassword,
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          phoneColumnMissing?: boolean;
        };
        if (!response.ok) {
          throw new Error(payload.error || 'Failed to create owner account.');
        }
        toast.success(
          'Pharmacy owner created',
          payload.phoneColumnMissing
            ? 'Account created. Apply the profiles.phone migration to save phone numbers.'
            : `${parsed.data.email} can now sign in with the assigned initial password.`,
        );
      } else {
        const created = await repositories.users.createOwner({
          fullName: parsed.data.fullName,
          email: parsed.data.email,
          pharmacyId: parsed.data.pharmacyId,
          phone: parsed.data.phone,
        });
        if (created.pharmacyId) {
          await repositories.pharmacies.updateProfile(
            created.pharmacyId,
            { ownerId: created.id },
            { actorRoleId: 'super_admin' },
          );
        }
        await authProvider.setPassword(created.id, created.email, parsed.data.password!);
        await logAction({
          pharmacyId: created.pharmacyId,
          action: 'owner.created',
          module: 'users',
          entityType: 'user',
          entityId: created.id,
          summary: `Created pharmacy owner account "${created.fullName}" (${created.email}) for pharmacy ID ${created.pharmacyId}.`,
          newValue: {
            email: created.email,
            roleId: 'pharmacy_owner',
            pharmacyId: created.pharmacyId,
          },
        });
        toast.success(
          'Pharmacy owner created',
          'Password saved securely as a salted PBKDF2 hash.',
        );
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error('Save failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !isRealSuperAdmin) return;
    setResettingPw(true);
    try {
      const response = await fetch(
        `/api/admin/owners/${encodeURIComponent(resetTarget.id)}/reset-password`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        toast.error(
          'Password reset unavailable',
          payload.error || 'Unable to trigger Supabase Auth password reset.',
        );
        return;
      }
      toast.success(
        'Reset email sent',
        payload.message || `Password reset link sent to ${resetTarget.email}.`,
      );
      setResetTarget(null);
      await load();
    } catch (err) {
      toast.error(
        'Password reset failed',
        err instanceof Error ? err.message : 'Unable to send reset email.',
      );
    } finally {
      setResettingPw(false);
    }
  };

  const confirmDeleteOwner = async () => {
    if (!deleteTarget || !isRealSuperAdmin || !deleteConfirmed) return;
    if (deleteTarget.id === currentUser?.id) {
      toast.error('Action blocked', 'You cannot delete the currently logged-in Super Admin account.');
      setDeleteTarget(null);
      setDeleteConfirmed(false);
      return;
    }

    setDeleting(true);
    try {
      const response = await fetch(
        `/api/admin/owners/${encodeURIComponent(deleteTarget.id)}`,
        { method: 'DELETE' },
      );
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        toast.error(
          'Could not delete owner',
          payload.error || 'Server-side Supabase Admin deletion failed.',
        );
        return;
      }
      toast.success(
        'Owner account deleted',
        `${deleteTarget.fullName} was removed. Their pharmacy and all pharmacy records were preserved.`,
      );
      setDeleteTarget(null);
      setDeleteConfirmed(false);
      await load();
    } catch (err) {
      toast.error(
        'Delete failed',
        err instanceof Error ? err.message : 'Unable to delete owner account.',
      );
    } finally {
      setDeleting(false);
    }
  };

  const confirmStatusChange = async () => {
    if (!statusAction || !isRealSuperAdmin) return;
    const { target, nextStatus } = statusAction;
    if (target.id === currentUser?.id) {
      toast.error('Action blocked', 'You cannot suspend your own Super Admin account.');
      setStatusAction(null);
      return;
    }

    setUpdatingStatus(true);
    try {
      if (session?.provider === 'supabase') {
        const response = await fetch(
          `/api/admin/owners/${encodeURIComponent(target.id)}/status`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: nextStatus === 'active' ? 'active' : 'suspended',
            }),
          },
        );
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || 'Unable to change account status.');
        }
      } else {
        await repositories.users.setStatus(target.id, nextStatus);
        await logAction({
          pharmacyId: target.pharmacyId,
          action:
            nextStatus === 'active'
              ? 'owner.reactivated'
              : nextStatus === 'inactive'
                ? 'owner.suspended'
                : `owner.${nextStatus}`,
          module: 'users',
          entityType: 'user',
          entityId: target.id,
          summary: `${
            nextStatus === 'active'
              ? 'Reactivated'
              : nextStatus === 'inactive'
                ? 'Suspended'
                : `Changed status to ${nextStatus} for`
          } pharmacy owner "${target.fullName}".`,
          previousValue: { status: target.status },
          newValue: { status: nextStatus },
        });
      }
      toast.success(
        nextStatus === 'active' ? 'Owner reactivated' : nextStatus === 'inactive' ? 'Owner suspended' : 'Status updated',
        `${target.fullName} is now ${nextStatus === 'inactive' ? 'suspended' : nextStatus}.`,
      );
      setStatusAction(null);
      await load();
    } catch (err) {
      toast.error(
        'Cannot update status',
        err instanceof Error ? err.message : 'Unable to change account status.',
      );
      setStatusAction(null);
    } finally {
      setUpdatingStatus(false);
    }
  };

  if (loading && owners.length === 0) return <LoadingState label="Loading pharmacy owners..." />;

  const statusTone = (status: UserStatus) => {
    switch (status) {
      case 'active':
        return 'green';
      case 'inactive':
        return 'amber';
      case 'revoked':
        return 'rose';
    }
  };

  const statusLabel = (status: UserStatus) => {
    switch (status) {
      case 'active':
        return 'Active';
      case 'inactive':
        return 'Suspended';
      case 'revoked':
        return 'Revoked';
    }
  };

  return (
    <>
      <Title
        eyebrow="Platform Administration"
        title="Pharmacy owners"
        desc="Create and manage pharmacy owner accounts linked to assigned pharmacies. Staff accounts and invitations are intentionally disabled."
        action={
          isRealSuperAdmin && (
            <Btn onClick={openCreateOwner}>
              <Plus size={16} /> Create owner account
            </Btn>
          )
        }
      />

      <Card className="mb-5 !p-4">
        <div className="grid gap-3 md:grid-cols-[1.8fr_1fr]">
          <div className="relative">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search owner name, email, pharmacy, or slug..."
              className="pl-10"
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | UserStatus)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Suspended</option>
            <option value="revoked">Revoked</option>
          </Select>
        </div>
      </Card>

      <Card className="!p-0 overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={<Store size={24} />}
            title="No pharmacy owners found"
            description="Create a pharmacy owner account and link it to an assigned pharmacy."
            action={
              isRealSuperAdmin ? (
                <Btn onClick={openCreateOwner}>
                  <Plus size={16} /> Create owner account
                </Btn>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Owner account</th>
                  <th className="px-4 py-3.5">Assigned pharmacy</th>
                  <th className="px-4 py-3.5">Role</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Last login</th>
                  {isRealSuperAdmin && <th className="px-5 py-3.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {filtered.map((owner) => {
                  const pharmacy = pharmacies.find((p) => p.id === owner.pharmacyId);
                  return (
                    <tr key={owner.id} className="hover:bg-[#fafcfb]">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">
                            {getInitials(owner.fullName)}
                          </span>
                          <div className="min-w-0">
                            <b className="block truncate text-[#123b33]">{owner.fullName}</b>
                            <div className="truncate text-xs text-slate-500">{owner.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-xs font-semibold text-[#123b33]">
                          {pharmacy?.name ?? owner.pharmacyId ?? 'Unassigned'}
                        </div>
                        {pharmacy && (
                          <div className="font-mono text-[10px] text-slate-400">
                            ID: {pharmacy.id} · /{pharmacy.slug}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone="teal">
                          <Shield size={11} />
                          Pharmacy Owner
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge dot tone={statusTone(owner.status)}>
                          {statusLabel(owner.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-500">
                        {owner.lastLoginAt ? formatDateTime(owner.lastLoginAt) : 'Never'}
                      </td>
                      {isRealSuperAdmin && (
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Edit ${owner.fullName}`}
                              title="Edit owner"
                              onClick={() => openEditOwner(owner)}
                              className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                            >
                              <Edit3 size={15} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Reset password for ${owner.fullName}`}
                              title="Send password reset email"
                              onClick={() => setResetTarget(owner)}
                              className="rounded-lg p-2 text-slate-500 hover:bg-sky-50 hover:text-sky-700"
                            >
                              <KeyRound size={15} />
                            </button>
                            {owner.status !== 'active' && (
                              <button
                                type="button"
                                aria-label={`Reactivate ${owner.fullName}`}
                                title="Reactivate account"
                                onClick={() =>
                                  setStatusAction({ target: owner, nextStatus: 'active' })
                                }
                                className="rounded-lg p-2 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                              >
                                <UserCheck size={15} />
                              </button>
                            )}
                            {owner.status === 'active' && owner.id !== currentUser?.id && (
                              <button
                                type="button"
                                aria-label={`Suspend ${owner.fullName}`}
                                title="Suspend account"
                                onClick={() =>
                                  setStatusAction({ target: owner, nextStatus: 'inactive' })
                                }
                                className="rounded-lg p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                              >
                                <UserX size={15} />
                              </button>
                            )}
                            {owner.status !== 'revoked' && owner.id !== currentUser?.id && (
                              <button
                                type="button"
                                aria-label={`Revoke ${owner.fullName}`}
                                title="Revoke access"
                                onClick={() =>
                                  setStatusAction({ target: owner, nextStatus: 'revoked' })
                                }
                                className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Ban size={15} />
                              </button>
                            )}
                            {owner.id !== currentUser?.id && owner.roleId === 'pharmacy_owner' && (
                              <button
                                type="button"
                                aria-label={`Delete ${owner.fullName}`}
                                title="Delete owner account"
                                onClick={() => {
                                  setDeleteTarget(owner);
                                  setDeleteConfirmed(false);
                                }}
                                className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create / Edit Owner Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit pharmacy owner' : 'Create pharmacy owner account'}
        subtitle={
          editing
            ? `Update details or assigned pharmacy for ${editing.fullName}.`
            : 'Manually provision an owner account with email and initial password. No email invitation required.'
        }
        footer={
          <>
            <Btn secondary onClick={() => setModalOpen(false)}>
              Cancel
            </Btn>
            <Btn loading={saving} onClick={handleSaveOwner}>
              {editing ? 'Save changes' : 'Create account'}
            </Btn>
          </>
        }
      >
        <form onSubmit={handleSaveOwner} className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner full name" error={errors.fullName} required>
            <Input
              value={form.fullName}
              onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
              placeholder="e.g. Rajesh Gupta"
            />
          </Field>
          <Field label="Login email" error={errors.email} required>
            <div className="relative">
              <Mail
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <Input
                type="email"
                className="pl-9"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="owner@pharmacy.local"
              />
            </div>
          </Field>
          <Field
            label="Assigned pharmacy"
            error={errors.pharmacyId}
            hint={
              !editing && availablePharmaciesForCreate.length === 0
                ? 'All registered pharmacies already have an active owner. Register a new pharmacy first.'
                : 'Required — pharmacies with an active owner cannot be reassigned here.'
            }
            required
          >
            <Select
              value={form.pharmacyId}
              onChange={(e) => {
                setForm((f) => ({ ...f, pharmacyId: e.target.value }));
                if (errors.pharmacyId) {
                  setErrors((prev) => ({ ...prev, pharmacyId: '' }));
                }
              }}
            >
              <option value="">Select a registered pharmacy</option>
              {pharmacies.map((p) => {
                const existingOwner = activeOwnerByPharmacy.get(p.id);
                const takenByOther = Boolean(
                  existingOwner &&
                    existingOwner.id !== editing?.id &&
                    (!editing || editing.status === 'active'),
                );
                return (
                  <option key={p.id} value={p.id} disabled={takenByOther}>
                    {p.name} (/{p.slug})
                    {takenByOther ? ' — Active owner assigned' : ''}
                  </option>
                );
              })}
            </Select>
          </Field>
          <Field label="Phone number (optional)" error={errors.phone}>
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="Optional"
            />
          </Field>
          {!editing && (
            <>
              <Field
                label="Initial password"
                error={errors.password}
                hint="Minimum 8 characters"
                required
              >
                <div className="relative">
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="pr-11"
                    value={form.password}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, password: e.target.value }));
                      if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                    }}
                    placeholder="Enter initial password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide initial password' : 'Show initial password'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>
              <Field
                label="Confirm password"
                error={errors.confirmPassword}
                required
              >
                <div className="relative">
                  <Input
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="pr-11"
                    value={form.confirmPassword}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, confirmPassword: e.target.value }));
                      if (errors.confirmPassword) {
                        setErrors((prev) => ({ ...prev, confirmPassword: '' }));
                      }
                    }}
                    placeholder="Re-enter initial password"
                  />
                  <button
                    type="button"
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    aria-pressed={showConfirmPassword}
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>
            </>
          )}
        </form>
      </Modal>

      {/* Supabase Auth Password Reset Modal (never exposes or accepts passwords) */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Reset password via Supabase Auth"
        subtitle={
          resetTarget
            ? `Send a secure password reset link to ${resetTarget.fullName}.`
            : undefined
        }
        maxWidth="max-w-md"
        footer={
          <>
            <Btn secondary onClick={() => setResetTarget(null)} disabled={resettingPw}>
              Cancel
            </Btn>
            <Btn loading={resettingPw} onClick={handleResetPassword}>
              <Mail size={15} /> Send reset email
            </Btn>
          </>
        }
      >
        <form onSubmit={handleResetPassword} className="space-y-3 text-sm text-slate-600">
          <div className="rounded-xl border border-[#e4ece8] bg-[#f8fbf9] p-3.5">
            <div className="font-semibold text-[#123b33]">{resetTarget?.fullName}</div>
            <div className="mt-0.5 text-xs text-slate-500">{resetTarget?.email}</div>
          </div>
          <p className="leading-6">
            This triggers a secure Supabase Auth password reset email so the owner can choose a new
            password directly. Existing passwords are never viewed, stored, or retrieved here.
          </p>
        </form>
      </Modal>

      {/* Delete Owner Confirmation Modal (preserves pharmacy & all records) */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (deleting) return;
          setDeleteTarget(null);
          setDeleteConfirmed(false);
        }}
        title="Delete owner account"
        subtitle="Permanent action — executes server-side via the Supabase Admin API."
        maxWidth="max-w-md"
        footer={
          <>
            <Btn
              secondary
              disabled={deleting}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteConfirmed(false);
              }}
            >
              Cancel
            </Btn>
            <Btn
              variant="danger"
              loading={deleting}
              disabled={!deleteConfirmed}
              onClick={confirmDeleteOwner}
            >
              <Trash2 size={15} /> Delete owner account
            </Btn>
          </>
        }
      >
        {deleteTarget && (() => {
          const assignedPharmacy = pharmacies.find((p) => p.id === deleteTarget.pharmacyId);
          return (
            <div className="space-y-4 text-sm text-slate-600">
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs leading-5 text-rose-800">
                Permanently deletes this owner&apos;s Supabase Auth account and profile. An audit
                record will be retained.
              </div>
              <div className="space-y-2 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] p-3.5">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Owner
                  </span>
                  <div className="font-semibold text-[#123b33]">{deleteTarget.fullName}</div>
                  <div className="text-xs text-slate-500">{deleteTarget.email}</div>
                </div>
                <div className="border-t border-[#e7eeeb] pt-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Assigned pharmacy (preserved)
                  </span>
                  <div className="font-semibold text-[#123b33]">
                    {assignedPharmacy?.name ?? deleteTarget.pharmacyId ?? 'None'}
                  </div>
                  {assignedPharmacy && (
                    <div className="font-mono text-[11px] text-slate-500">
                      /{assignedPharmacy.slug}
                    </div>
                  )}
                </div>
              </div>
              <p className="text-xs leading-5 text-slate-500">
                The associated pharmacy, medicines, drug licences, pharmacists, settings, and stock
                history will <strong>not</strong> be deleted.
              </p>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#d5e0db] bg-white p-3 text-xs font-medium text-[#18332d]">
                <input
                  type="checkbox"
                  checked={deleteConfirmed}
                  onChange={(e) => setDeleteConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                />
                <span>
                  I confirm I want to permanently delete{' '}
                  <strong>{deleteTarget.fullName}</strong> while keeping the pharmacy and all its
                  records intact.
                </span>
              </label>
            </div>
          );
        })()}
      </Modal>

      <ConfirmDialog
        open={Boolean(statusAction)}
        onClose={() => setStatusAction(null)}
        onConfirm={confirmStatusChange}
        loading={updatingStatus}
        danger={statusAction?.nextStatus === 'revoked'}
        title={
          statusAction?.nextStatus === 'revoked'
            ? 'Revoke owner access'
            : statusAction?.nextStatus === 'inactive'
              ? 'Suspend owner account'
              : 'Reactivate owner account'
        }
        confirmLabel={
          statusAction?.nextStatus === 'revoked'
            ? 'Revoke access'
            : statusAction?.nextStatus === 'inactive'
              ? 'Suspend owner'
              : 'Reactivate owner'
        }
        message={
          statusAction?.nextStatus === 'inactive'
            ? `Suspend "${statusAction.target.fullName}"? They will be temporarily prevented from accessing the pharmacy dashboard until reactivated. Their pharmacy and records will remain intact.`
            : statusAction?.nextStatus === 'active'
              ? `Reactivate "${statusAction.target.fullName}" and restore access to their assigned pharmacy dashboard?`
              : `Revoke access for "${statusAction?.target.fullName ?? ''}"?`
        }
      />
    </>
  );
}

export default function PharmacyOwnersPage() {
  return (
    <PermissionGuard superAdminOnly>
      <PharmacyOwnersContent />
    </PermissionGuard>
  );
}
