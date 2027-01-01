'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Globe,
  Package,
  Plus,
  Search,
  Store,
  Trash2,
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
  Textarea,
  Title,
} from '@/components/ui';
import { getPharmacyPublicUrl } from '@/lib/public-url';
import { repositories } from '@/lib/repositories';
import { Pharmacy, PharmacyType, UserAccount } from '@/lib/types';
import { formatDate, getLicenseStatus, sanitizeSlugTyping, slugify } from '@/lib/utils';
import {
  WebsiteUrlType,
  validatePharmacyProfile,
  validateWebsiteUrlSlug,
} from '@/lib/validation/schemas';

const PUBLIC_SITE_DOMAIN = 'pharmacomply.health';

function buildPublicUrlPreview(urlType: WebsiteUrlType, slug: string): string {
  const clean = slug.trim().toLowerCase();
  if (urlType === 'subdomain') {
    return `https://${clean || 'snmedical'}.${PUBLIC_SITE_DOMAIN}`;
  }
  return `https://${PUBLIC_SITE_DOMAIN}/${clean || 'sn-medical-store'}`;
}

interface PharmacyFormState {
  name: string;
  slug: string;
  websiteUrlType: WebsiteUrlType;
  pharmacyType: '' | PharmacyType;
  address: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  openingHours: string;
  about: string;
}

const emptyForm: PharmacyFormState = {
  name: '',
  slug: '',
  websiteUrlType: 'path',
  pharmacyType: '',
  address: '',
  city: '',
  state: 'Uttar Pradesh',
  phone: '',
  email: '',
  openingHours: 'Mon–Sat: 9:00 AM – 9:00 PM',
  about: '',
};

function PharmaciesContent() {
  const toast = useToast();
  const {
    session,
    pharmacies,
    activePharmacyId,
    setActivePharmacyId,
    refreshWorkspace,
    logAction,
    dataRevision,
  } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [owners, setOwners] = useState<UserAccount[]>([]);
  const [baseUrl, setBaseUrl] = useState('https://pharmacomply.example/p');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Pharmacy | null>(null);
  const [form, setForm] = useState<PharmacyFormState>(emptyForm);
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [statusTarget, setStatusTarget] = useState<Pharmacy | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Pharmacy | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const deleteInFlightRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ownersList, url] = await Promise.all([
        repositories.users.listOwners(),
        repositories.settings.getDefaultSiteBaseUrl(),
      ]);
      setOwners(ownersList);
      setBaseUrl(url);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pharmacies.filter((p) => {
      const owner = owners.find((o) => o.id === p.ownerId || o.pharmacyId === p.id);
      const matchesQ =
        !q ||
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        (owner?.fullName ?? '').toLowerCase().includes(q) ||
        (owner?.email ?? '').toLowerCase().includes(q);
      const matchesStatus =
        statusFilter === 'all' || (statusFilter === 'active' ? p.isActive : !p.isActive);
      return matchesQ && matchesStatus;
    });
  }, [pharmacies, owners, search, statusFilter]);

  const normalizedFormSlug = form.slug.trim().replace(/-+$/, '').toLowerCase();
  const activeUrlType: WebsiteUrlType = editing ? 'path' : form.websiteUrlType;
  const publicUrlPreview = useMemo(
    () => buildPublicUrlPreview(activeUrlType, normalizedFormSlug),
    [activeUrlType, normalizedFormSlug],
  );

  const isSlugTaken = useMemo(() => {
    if (!normalizedFormSlug) return false;
    return pharmacies.some(
      (p) => p.id !== editing?.id && p.slug.toLowerCase() === normalizedFormSlug,
    );
  }, [pharmacies, editing, normalizedFormSlug]);

  const liveSlugError = useMemo(() => {
    if (errors.slug) return errors.slug;
    if (!form.slug) return undefined;
    const formatError = validateWebsiteUrlSlug(
      form.slug.replace(/-+$/, ''),
      activeUrlType,
    );
    if (formatError) return formatError;
    if (isSlugTaken) {
      return activeUrlType === 'subdomain'
        ? 'This subdomain matches an existing pharmacy slug. Please choose a different value.'
        : 'This slug is already in use. Please choose a different slug.';
    }
    return undefined;
  }, [errors.slug, form.slug, isSlugTaken, activeUrlType]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setSlugManuallyEdited(false);
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (pharmacy: Pharmacy) => {
    setEditing(pharmacy);
    setForm({
      name: pharmacy.name,
      slug: pharmacy.slug,
      websiteUrlType: 'path',
      pharmacyType: pharmacy.pharmacyType === 'hospital' ? 'hospital' : 'retail',
      address: pharmacy.address,
      city: pharmacy.city,
      state: pharmacy.state,
      phone: pharmacy.phone,
      email: pharmacy.email,
      openingHours: pharmacy.openingHours,
      about: pharmacy.about,
    });
    setSlugManuallyEdited(true);
    setErrors({});
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedSlug = form.slug.trim().replace(/-+$/, '');
    const candidate = { ...form, slug: cleanedSlug };
    const parsed = validatePharmacyProfile(candidate);
    const nextErrors: Record<string, string> = parsed.success ? {} : { ...parsed.errors };

    const urlSlugError = validateWebsiteUrlSlug(cleanedSlug, activeUrlType);
    if (urlSlugError) {
      nextErrors.slug = urlSlugError;
    }

    if (form.pharmacyType !== 'retail' && form.pharmacyType !== 'hospital') {
      nextErrors.pharmacyType = 'Select a pharmacy type (Retail Pharmacy or Hospital Pharmacy).';
    }

    if (
      cleanedSlug &&
      !nextErrors.slug &&
      pharmacies.some(
        (p) => p.id !== editing?.id && p.slug.toLowerCase() === cleanedSlug.toLowerCase(),
      )
    ) {
      nextErrors.slug =
        activeUrlType === 'subdomain'
          ? 'This subdomain matches an existing pharmacy slug. Please choose a different value.'
          : 'This slug is already in use. Please choose a different slug.';
    }

    if (
      Object.keys(nextErrors).length > 0 ||
      !parsed.success ||
      (form.pharmacyType !== 'retail' && form.pharmacyType !== 'hospital')
    ) {
      setErrors(nextErrors);
      if (cleanedSlug !== form.slug) {
        setForm((f) => ({ ...f, slug: cleanedSlug }));
      }
      return;
    }

    const selectedPharmacyType: PharmacyType = form.pharmacyType;
    const registrationPayload = {
      ...parsed.data,
      pharmacyType: selectedPharmacyType,
      websiteUrlType: activeUrlType,
      slug: cleanedSlug,
      publicUrlPreview: buildPublicUrlPreview(activeUrlType, cleanedSlug),
    };

    setErrors({});
    setSaving(true);
    try {
      if (editing) {
        const updated = await repositories.pharmacies.updateProfile(
          editing.id,
          { ...parsed.data, pharmacyType: selectedPharmacyType },
          { actorRoleId: 'super_admin' },
        );
        await logAction({
          pharmacyId: updated.id,
          action: 'pharmacy.updated',
          module: 'pharmacy',
          entityType: 'pharmacy',
          entityId: updated.id,
          summary: `Updated pharmacy "${updated.name}" (slug: /${updated.slug}, type: ${updated.pharmacyType ?? selectedPharmacyType}).`,
        });
        toast.success('Pharmacy updated', `${updated.name} saved.`);
      } else {
        const created = await repositories.pharmacies.create(
          {
            name: registrationPayload.name,
            slug: registrationPayload.slug,
            websiteUrlType: registrationPayload.websiteUrlType,
            pharmacyType: registrationPayload.pharmacyType,
            address: registrationPayload.address,
            city: registrationPayload.city,
            state: registrationPayload.state,
            phone: registrationPayload.phone,
            email: registrationPayload.email,
            openingHours: registrationPayload.openingHours,
            about: registrationPayload.about,
          },
          { actorRoleId: 'super_admin' },
        );
        await logAction({
          pharmacyId: created.id,
          action: 'pharmacy.created',
          module: 'pharmacy',
          entityType: 'pharmacy',
          entityId: created.id,
          summary: `Registered ${selectedPharmacyType === 'hospital' ? 'hospital' : 'retail'} pharmacy "${created.name}" (ID: ${created.id}, slug: /${created.slug}).`,
          newValue: {
            id: created.id,
            name: created.name,
            slug: created.slug,
            pharmacyType: selectedPharmacyType,
            websiteUrlType: registrationPayload.websiteUrlType,
            publicUrlPreview: registrationPayload.publicUrlPreview,
          },
        });
        toast.success(
          'Pharmacy registered',
          `${created.name} created. Next: create an owner account under Owners & Accounts.`,
        );
      }
      setModalOpen(false);
      await refreshWorkspace();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save pharmacy.';
      if (
        message.toLowerCase().includes('slug') ||
        message.toLowerCase().includes('subdomain')
      ) {
        setErrors((prev) => ({ ...prev, slug: message }));
      }
      toast.error('Save failed', message);
    } finally {
      setSaving(false);
    }
  };

  const confirmToggleActive = async () => {
    if (!statusTarget) return;
    const pharmacy = statusTarget;
    const next = !pharmacy.isActive;
    setUpdatingStatus(true);
    try {
      if (session?.provider === 'supabase') {
        const response = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(pharmacy.id)}/status`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: next ? 'active' : 'inactive' }),
          },
        );
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || 'Unable to update pharmacy status.');
        }
      } else {
        await repositories.pharmacies.setActive(
          pharmacy.id,
          next,
          next ? 'active' : 'suspended',
          { actorRoleId: 'super_admin' },
        );
        await logAction({
          pharmacyId: pharmacy.id,
          action: next ? 'pharmacy.reactivated' : 'pharmacy.deactivated',
          module: 'pharmacy',
          entityType: 'pharmacy',
          entityId: pharmacy.id,
          summary: `${next ? 'Reactivated' : 'Deactivated'} pharmacy "${pharmacy.name}" (all records retained).`,
          previousValue: { isActive: pharmacy.isActive, status: pharmacy.isActive ? 'active' : 'inactive' },
          newValue: { isActive: next, status: next ? 'active' : 'inactive' },
        });
      }
      await refreshWorkspace();
      toast.success(
        next ? 'Pharmacy reactivated' : 'Pharmacy deactivated',
        next
          ? `${pharmacy.name} is active again.`
          : `${pharmacy.name} is now inactive. All medicines, licences, pharmacists, and records are preserved.`,
      );
      setStatusTarget(null);
    } catch (err) {
      toast.error(
        'Status update failed',
        err instanceof Error ? err.message : 'Unable to update pharmacy status.',
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  const openDeleteModal = (pharmacy: Pharmacy) => {
    if (deleteInFlightRef.current) return;
    setDeleteTarget(pharmacy);
    setDeleteConfirmName('');
  };

  const closeDeleteModal = () => {
    if (deleting || deleteInFlightRef.current) return;
    setDeleteTarget(null);
    setDeleteConfirmName('');
  };

  const deleteNameMatches =
    Boolean(deleteTarget) && deleteConfirmName.trim() === deleteTarget?.name;

  const confirmDeletePharmacy = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!deleteTarget || !deleteNameMatches || deleteInFlightRef.current || deleting) {
      return;
    }

    if (session?.provider !== 'supabase') {
      toast.error(
        'Unavailable in demo mode',
        'Permanent tenant deletion uses the Supabase server RPC and is disabled in Local Demo Mode.',
      );
      return;
    }

    const target = deleteTarget;
    deleteInFlightRef.current = true;
    setDeleting(true);
    try {
      const response = await fetch(
        `/api/admin/pharmacies/${encodeURIComponent(target.id)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmName: deleteConfirmName.trim() }),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        failedOwnerAuthDeletions?: Array<{ ownerId: string; error: string }>;
        storageCleanup?: {
          failedJobs?: number;
          removedObjects?: number;
          failedObjects?: number;
        };
      };

      if (!response.ok) {
        throw new Error(payload.error || 'Unable to delete pharmacy.');
      }

      setDeleteTarget(null);
      setDeleteConfirmName('');
      await Promise.all([refreshWorkspace(), load()]);

      const failedAuthCount = payload.failedOwnerAuthDeletions?.length ?? 0;
      const failedStorageJobs = payload.storageCleanup?.failedJobs ?? 0;
      if (failedAuthCount > 0 || failedStorageJobs > 0) {
        toast.warning(
          'Pharmacy deleted with pending cleanup',
          `${target.name} was removed from the database, but ${
            failedStorageJobs > 0
              ? `${failedStorageJobs} Storage cleanup job(s) stayed queued for retry`
              : ''
          }${failedStorageJobs > 0 && failedAuthCount > 0 ? ' and ' : ''}${
            failedAuthCount > 0
              ? `${failedAuthCount} owner auth account(s) could not be removed`
              : ''
          }.`,
        );
      } else {
        toast.success(
          'Pharmacy permanently deleted',
          `${target.name} and all associated records were removed. Historical audit logs were preserved.`,
        );
      }
    } catch (err) {
      toast.error(
        'Delete failed',
        err instanceof Error ? err.message : 'Unable to delete pharmacy.',
      );
    } finally {
      deleteInFlightRef.current = false;
      setDeleting(false);
    }
  };

  if (loading) return <LoadingState label="Loading pharmacies..." />;

  return (
    <>
      <Title
        eyebrow="Super Admin"
        title="Pharmacies / Stores"
        desc="Register pharmacies with unique public slugs. After registering a store, create and assign its owner under Owners & Accounts."
        action={
          <Btn onClick={openCreate}>
            <Plus size={16} /> Register pharmacy
          </Btn>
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
              placeholder="Search ID, pharmacy name, slug, city, or owner..."
              className="pl-10"
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            aria-label="Filter by pharmacy status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </div>
      </Card>

      <Card className="!p-0 overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={<Store size={24} />}
            title="No pharmacies found"
            description="Adjust your search filter or register a new pharmacy store."
            action={
              <Btn onClick={openCreate}>
                <Plus size={16} /> Register pharmacy
              </Btn>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Pharmacy / ID</th>
                  <th className="px-4 py-3.5">Assigned slug & URL</th>
                  <th className="px-4 py-3.5">Owner account</th>
                  <th className="px-4 py-3.5">Licence / Created</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {filtered.map((p) => {
                  const owner = owners.find((o) => o.id === p.ownerId || o.pharmacyId === p.id);
                  const lic = getLicenseStatus(p.license.expiryDate);
                  const isSelected = p.id === activePharmacyId;
                  const publicUrl = getPharmacyPublicUrl(p);
                  return (
                    <tr key={p.id} className="hover:bg-[#fafcfb]">
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-[#123b33]">{p.name}</b>
                          <Badge tone={p.pharmacyType === 'hospital' ? 'blue' : 'slate'}>
                            {p.pharmacyType === 'hospital' ? 'Hospital' : 'Retail'}
                          </Badge>
                          {isSelected && <Badge tone="teal">Active workspace</Badge>}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                          ID: {p.id} · {p.city}, {p.state}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-mono text-xs font-semibold text-brand-700">
                          /{p.slug}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-400">
                          <ExternalLink size={11} />
                          <span className="max-w-[180px] truncate">{publicUrl}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        {owner ? (
                          <>
                            <b className="block text-[#123b33]">{owner.fullName}</b>
                            <span className="text-slate-500">{owner.email}</span>
                          </>
                        ) : (
                          <span className="text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <div>
                          <Badge
                            tone={
                              lic === 'expired'
                                ? 'rose'
                                : lic === 'expiring_soon'
                                  ? 'amber'
                                  : lic === 'valid'
                                    ? 'green'
                                    : 'slate'
                            }
                          >
                            {lic === 'unknown' ? 'Pending' : lic.replace('_', ' ')}
                          </Badge>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">
                          Created {formatDate(p.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge dot tone={p.isActive ? 'green' : 'amber'}>
                          {p.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Edit ${p.name}`}
                            onClick={() => openEdit(p)}
                            className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                          >
                            <Edit3 size={15} />
                          </button>
                          <Link
                            href="/admin/inventory"
                            onClick={() => setActivePharmacyId(p.id)}
                            title="Manage medicines for this store"
                            className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                          >
                            <Package size={15} />
                          </Link>
                          <Btn size="sm" variant="ghost" onClick={() => setStatusTarget(p)}>
                            {p.isActive ? 'Deactivate' : 'Reactivate'}
                          </Btn>
                          <button
                            type="button"
                            aria-label={`Delete ${p.name}`}
                            title={`Delete ${p.name}`}
                            onClick={() => openDeleteModal(p)}
                            disabled={deleting}
                            className="rounded-lg p-2 text-rose-500 transition hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit pharmacy: ${editing.name}` : 'Register new pharmacy'}
        subtitle={
          editing
            ? 'Only Super Admin can edit store details or change unique public slugs.'
            : 'Creates the pharmacy record with an auto-generated UUID. Assign an owner separately under Owners & Accounts.'
        }
        maxWidth="max-w-2xl"
        footer={
          <>
            <Btn secondary onClick={() => setModalOpen(false)}>
              Cancel
            </Btn>
            <Btn
              loading={saving}
              disabled={isSlugTaken || Boolean(liveSlugError)}
              onClick={handleSave}
            >
              <CheckCircle2 size={15} />
              {editing ? 'Save changes' : 'Register pharmacy'}
            </Btn>
          </>
        }
      >
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          {editing && (
            <Field label="Pharmacy UUID" hint="Generated automatically; cannot be changed" className="sm:col-span-2">
              <Input disabled value={editing.id} className="font-mono text-xs" />
            </Field>
          )}
          <Field label="Pharmacy name" error={errors.name} required>
            <Input
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                setForm((f) => ({
                  ...f,
                  name,
                  slug: editing || slugManuallyEdited ? f.slug : slugify(name),
                }));
                if (errors.slug && !editing && !slugManuallyEdited) {
                  setErrors((prev) => ({ ...prev, slug: '' }));
                }
              }}
              placeholder="e.g. Jha Medical"
            />
          </Field>
          <Field
            label={activeUrlType === 'subdomain' ? 'Unique subdomain' : 'Unique public slug'}
            error={liveSlugError}
            hint={editing ? `Public URL: ${publicUrlPreview}` : undefined}
            required
          >
            <Input
              value={form.slug}
              onChange={(e) => {
                setSlugManuallyEdited(true);
                setForm((f) => ({ ...f, slug: sanitizeSlugTyping(e.target.value) }));
                if (errors.slug) {
                  setErrors((prev) => ({ ...prev, slug: '' }));
                }
              }}
              onBlur={() => {
                const trimmed = slugify(form.slug);
                if (trimmed !== form.slug) {
                  setForm((f) => ({ ...f, slug: trimmed }));
                }
              }}
              placeholder={activeUrlType === 'subdomain' ? 'snmedical' : 'sn-medical-store'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
          {!editing && (
            <fieldset className="space-y-2 sm:col-span-2">
              <legend className="flex items-center gap-1.5 text-xs font-semibold text-[#184339]">
                <Globe size={13} className="text-brand-600" />
                Website URL type <span className="text-rose-500">*</span>
              </legend>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {(
                  [
                    { value: 'path' as WebsiteUrlType, title: 'Path-based URL' },
                    { value: 'subdomain' as WebsiteUrlType, title: 'Subdomain-based URL' },
                  ]
                ).map((option) => {
                  const selected = form.websiteUrlType === option.value;
                  return (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 transition ${
                        selected
                          ? 'border-brand-500 bg-brand-50/70 ring-1 ring-brand-500/20'
                          : 'border-[#dce6e1] bg-white hover:border-brand-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="website-url-type"
                        value={option.value}
                        checked={selected}
                        onChange={() => {
                          setForm((f) => ({ ...f, websiteUrlType: option.value }));
                          if (errors.slug) {
                            setErrors((prev) => ({ ...prev, slug: '' }));
                          }
                        }}
                        className="accent-brand-600"
                      />
                      <span className="text-xs font-bold text-[#123b33]">{option.title}</span>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#e4ece8] bg-[#f8fbf9] px-3 py-2 text-[11px] text-slate-600">
                <span className="font-semibold text-[#123b33]">Live URL preview:</span>
                <span className="break-all font-mono font-semibold text-brand-700">
                  {publicUrlPreview}
                </span>
              </div>
            </fieldset>
          )}
          <Field
            label="Pharmacy Type"
            error={errors.pharmacyType}
            required
            className="sm:col-span-2"
          >
            <Select
              value={form.pharmacyType}
              onChange={(e) => {
                const nextType = e.target.value as '' | PharmacyType;
                setForm((f) => ({ ...f, pharmacyType: nextType }));
                if (errors.pharmacyType) {
                  setErrors((prev) => ({ ...prev, pharmacyType: '' }));
                }
              }}
              aria-label="Pharmacy Type"
            >
              <option value="">Select pharmacy type...</option>
              <option value="retail">Retail Pharmacy</option>
              <option value="hospital">Hospital Pharmacy</option>
            </Select>
          </Field>
          <Field label="Address" error={errors.address} required className="sm:col-span-2">
            <Input
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            />
          </Field>
          <Field label="City" error={errors.city} required>
            <Input
              value={form.city}
              onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
            />
          </Field>
          <Field label="State" error={errors.state} required>
            <Input
              value={form.state}
              onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
            />
          </Field>
          <Field label="Phone" error={errors.phone} required>
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </Field>
          <Field label="Email" error={errors.email} required>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </Field>
          <Field label="Opening hours" error={errors.openingHours} required className="sm:col-span-2">
            <Input
              value={form.openingHours}
              onChange={(e) => setForm((f) => ({ ...f, openingHours: e.target.value }))}
            />
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <Textarea
              value={form.about}
              onChange={(e) => setForm((f) => ({ ...f, about: e.target.value }))}
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onClose={() => {
          if (!updatingStatus) setStatusTarget(null);
        }}
        onConfirm={confirmToggleActive}
        loading={updatingStatus}
        danger={Boolean(statusTarget?.isActive)}
        title={
          statusTarget?.isActive ? 'Deactivate pharmacy' : 'Reactivate pharmacy'
        }
        confirmLabel={statusTarget?.isActive ? 'Deactivate pharmacy' : 'Reactivate pharmacy'}
        message={
          statusTarget?.isActive
            ? `Deactivate "${statusTarget.name}"? All medicines, drug licences, pharmacists, settings, and stock history will be retained. Its public page will become unavailable, and its assigned owner will not be able to access the pharmacy dashboard until reactivated. Super Admin can still view and manage this pharmacy.`
            : `Reactivate "${statusTarget?.name ?? ''}"? Its public page and assigned owner dashboard access will be restored.`
        }
      />

      <Modal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteModal}
        title="Permanently delete pharmacy"
        subtitle="This action cannot be undone. Only proceed if you want to remove this entire tenant."
        maxWidth="max-w-lg"
        footer={
          <>
            <Btn secondary disabled={deleting} onClick={closeDeleteModal}>
              Cancel
            </Btn>
            <Btn
              variant="danger"
              loading={deleting}
              disabled={!deleteNameMatches || deleting}
              onClick={() => void confirmDeletePharmacy()}
            >
              <Trash2 size={15} />
              Delete permanently
            </Btn>
          </>
        }
      >
        {deleteTarget && (
          <form onSubmit={confirmDeletePharmacy} className="space-y-4">
            <div className="flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-600" />
              <div className="space-y-1">
                <p className="font-semibold text-rose-900">
                  Permanent deletion warning for &ldquo;{deleteTarget.name}&rdquo;
                </p>
                <p>
                  This permanently deletes the pharmacy, its URL mapping, website settings,
                  medicines, drug licences, pharmacists, stock history, notifications,
                  exclusive owner account, and stored images/documents. Historical platform
                  audit records will be preserved.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#e4ece8] bg-[#f8fbf9] px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Pharmacy name</span>
                <b className="text-[#123b33]">{deleteTarget.name}</b>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="text-slate-500">Pharmacy UUID</span>
                <span className="font-mono text-[11px] text-slate-600">{deleteTarget.id}</span>
              </div>
            </div>

            <Field
              label={`Type "${deleteTarget.name}" to confirm`}
              required
              hint="Confirmation is enabled only when the exact pharmacy name matches."
            >
              <Input
                value={deleteConfirmName}
                onChange={(e) => setDeleteConfirmName(e.target.value)}
                placeholder={deleteTarget.name}
                disabled={deleting}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </Field>
          </form>
        )}
      </Modal>
    </>
  );
}

export default function PharmaciesPage() {
  return (
    <PermissionGuard superAdminOnly>
      <PharmaciesContent />
    </PermissionGuard>
  );
}
