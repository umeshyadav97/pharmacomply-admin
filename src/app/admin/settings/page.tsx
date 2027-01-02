'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  Globe,
  History,
  KeyRound,
  Plus,
  QrCode,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  User,
  UserRound,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { PharmacyImagesCard } from '@/components/pharmacy-images-card';
import { QrCodeSvg } from '@/components/qr-code-card';
import { useToast } from '@/components/toast-provider';
import {
  Badge,
  Btn,
  Card,
  ConfirmDialog,
  Field,
  Input,
  LoadingState,
  Select,
  Switch,
  Title,
} from '@/components/ui';
import { authProvider } from '@/lib/auth/local-auth-provider';
import { buildQrSvg } from '@/lib/qr';
import { PLATFORM_URLS } from '@/lib/config/platform';
import { DEFAULT_PUBLIC_SITE_ORIGIN, getPharmacyPublicUrl } from '@/lib/public-url';
import { repositories } from '@/lib/repositories';
import {
  AccountPreferences,
  DrugLicenseRecord,
  Pharmacist,
  PharmacyPreferences,
} from '@/lib/types';
import { computeProfileCompleteness, formatDate, getLicenseStatus } from '@/lib/utils';
import { validatePasswordChange } from '@/lib/validation/schemas';

const IS_DEVELOPMENT = process.env.NODE_ENV === 'development';

function getLicenseBadge(lic: DrugLicenseRecord): {
  label: string;
  tone: 'green' | 'amber' | 'rose' | 'slate';
} {
  const status = getLicenseStatus(lic.expiryDate || null);
  if (status === 'expired') return { label: 'Expired', tone: 'rose' };
  if (status === 'expiring_soon') return { label: 'Expiring soon', tone: 'amber' };
  if (lic.verifiedStatus === 'verified') return { label: 'Verified', tone: 'green' };
  return { label: 'Pending verification', tone: 'slate' };
}

function SettingsContent() {
  const toast = useToast();
  const {
    session,
    user,
    activePharmacy,
    activePharmacyId,
    can,
    effectiveRole,
    isRealSuperAdmin,
    logAction,
    resetAllDemoData,
    refreshWorkspace,
    dataRevision,
  } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [pharmacyPrefs, setPharmacyPrefs] = useState<PharmacyPreferences | null>(null);
  const [accountPrefs, setAccountPrefs] = useState<AccountPreferences | null>(null);
  const [licenses, setLicenses] = useState<DrugLicenseRecord[]>([]);
  const [pharmacists, setPharmacists] = useState<Pharmacist[]>([]);
  const [brokenPhPhotoIds, setBrokenPhPhotoIds] = useState<Record<string, boolean>>({});
  const [savingPharmacy, setSavingPharmacy] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [togglingWebsite, setTogglingWebsite] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [savingPw, setSavingPw] = useState(false);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!user) return;
      setLoading(true);
      try {
        const [pPrefs, aPrefs, licList, phmList] = await Promise.all([
          activePharmacyId
            ? repositories.settings.getPharmacyPreferences(activePharmacyId)
            : Promise.resolve(null),
          repositories.settings.getAccountPreferences(user.id),
          activePharmacyId
            ? repositories.licenses.listByPharmacy(activePharmacyId)
            : Promise.resolve([]),
          activePharmacyId
            ? repositories.pharmacists.listByPharmacy(activePharmacyId)
            : Promise.resolve([]),
        ]);
        if (!active) return;
        setPharmacyPrefs(pPrefs);
        setAccountPrefs(aPrefs);
        setLicenses(licList);
        setPharmacists(phmList);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [user, activePharmacyId, dataRevision]);

  const handleToggleWebsitePublished = async (next: boolean) => {
    if (!activePharmacyId || !activePharmacy) return;
    setTogglingWebsite(true);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/website`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              section: 'pharmacy_info',
              isPublished: next,
              ...(next && activePharmacy.website.visibility === 'private'
                ? { visibility: 'public' }
                : {}),
            }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(body.error || 'Unable to update public website status.');
      } else {
        await repositories.pharmacies.updateWebsite(
          activePharmacyId,
          {
            isPublished: next,
            visibility:
              next && activePharmacy.website.visibility === 'private'
                ? 'public'
                : activePharmacy.website.visibility,
          },
          {
            actorRoleId: isRealSuperAdmin ? 'super_admin' : 'pharmacy_owner',
            expectedPharmacyId: isRealSuperAdmin ? undefined : activePharmacyId,
          },
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: next ? 'website.enabled' : 'website.disabled',
          module: 'website',
          entityType: 'pharmacy',
          entityId: activePharmacyId,
          summary: `${next ? 'Enabled' : 'Disabled'} public pharmacy website for ${activePharmacy.name}.`,
        });
      }
      await refreshWorkspace();
      toast.success(
        next ? 'Public website enabled' : 'Public website disabled',
        activePharmacy.name,
      );
    } catch (err) {
      toast.error('Update failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setTogglingWebsite(false);
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      toast.success('Copied', 'Public pharmacy URL copied to clipboard.');
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      toast.info('Public URL', url);
    }
  };

  const handleDownloadQr = (url: string, slug: string) => {
    const svg = buildQrSvg(url, { fg: '#123b33', bg: '#ffffff', quietZone: 4 });
    const img = new Image();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    img.onload = () => {
      const size = 1024;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const link = document.createElement('a');
        link.href = canvas.toDataURL('image/png');
        link.download = `${slug}-qr.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        toast.success('QR downloaded', `${slug}-qr.png`);
      }
      URL.revokeObjectURL(objectUrl);
    };
    img.src = objectUrl;
  };

  // Saves strictly pharmacy-scoped preferences (no global base URL, no fake notification toggles).
  const handleSavePharmacy = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePharmacyId || !pharmacyPrefs) return;
    setSavingPharmacy(true);
    try {
      const saved = await repositories.settings.updatePharmacyPreferences(activePharmacyId, {
        timezone: pharmacyPrefs.timezone,
        defaultUnit: pharmacyPrefs.defaultUnit,
        lowStockThreshold: Math.max(0, Number(pharmacyPrefs.lowStockThreshold) || 0),
        publicContactPhoneVisible: pharmacyPrefs.publicContactPhoneVisible,
        publicContactEmailVisible: pharmacyPrefs.publicContactEmailVisible,
      });
      setPharmacyPrefs(saved);
      if (session?.provider !== 'supabase') {
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'settings.updated',
          module: 'settings',
          entityType: 'settings',
          entityId: activePharmacyId,
          summary: `Updated inventory & contact preferences for ${activePharmacy?.name ?? activePharmacyId}.`,
        });
      }
      toast.success('Preferences saved', 'Pharmacy preferences updated.');
    } catch (err) {
      toast.error(
        'Save failed',
        err instanceof Error ? err.message : 'Unable to save pharmacy preferences.',
      );
    } finally {
      setSavingPharmacy(false);
    }
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !accountPrefs) return;
    setSavingAccount(true);
    try {
      await repositories.settings.updateAccountPreferences(user.id, {
        compactTables: accountPrefs.compactTables,
      });
      await refreshWorkspace();
      toast.success('Display preference saved', 'Table density preference updated.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const parsed = validatePasswordChange(pwForm);
    if (!parsed.success) {
      setPwErrors(parsed.errors);
      return;
    }
    setPwErrors({});
    setSavingPw(true);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch('/api/admin/account/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            currentPassword: parsed.data.currentPassword,
            newPassword: parsed.data.newPassword,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setPwErrors({ currentPassword: body.error || 'Unable to update password.' });
          return;
        }
        setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
        toast.success('Password updated', 'Your password has been updated.');
      setShowCurrentPw(false);
      setShowNewPw(false);
      setShowConfirmPw(false);
        return;
      }

      const result = await authProvider.changeOwnPassword(
        user.id,
        parsed.data.currentPassword,
        parsed.data.newPassword,
      );
      if (!result.success) {
        setPwErrors({ currentPassword: result.error ?? 'Could not update password.' });
        return;
      }
      await logAction({
        pharmacyId: user.pharmacyId,
        action: 'auth.password_changed',
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
        summary: `Updated account password for ${user.email}.`,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast.success(
        'Password updated',
        'Password updated.',
      );
    } finally {
      setSavingPw(false);
    }
  };

  const handleResetDemo = async () => {
    if (!IS_DEVELOPMENT || !isRealSuperAdmin || session?.provider === 'supabase') return;
    setResetting(true);
    try {
      await resetAllDemoData(true);
      setResetOpen(false);
      toast.success('Demo data reset', 'Local demo collections restored to seed defaults.');
    } finally {
      setResetting(false);
    }
  };

  if (loading || !accountPrefs) return <LoadingState label="Loading settings..." />;

  const completeness = activePharmacy ? computeProfileCompleteness(activePharmacy) : null;
  const expiredLicCount = licenses.filter((l) => getLicenseStatus(l.expiryDate) === 'expired').length;
  const expiringLicCount = licenses.filter(
    (l) => getLicenseStatus(l.expiryDate) === 'expiring_soon',
  ).length;
  const docsUploadedCount = licenses.filter((l) => Boolean(l.document)).length;
  const publicUrl = activePharmacy
    ? getPharmacyPublicUrl(activePharmacy)
    : DEFAULT_PUBLIC_SITE_ORIGIN;

  const showDevTools =
    IS_DEVELOPMENT && isRealSuperAdmin && session?.provider !== 'supabase';

  return (
    <>
      <Title
        eyebrow={isRealSuperAdmin ? 'Platform Settings' : 'Settings'}
        title={isRealSuperAdmin ? 'Platform & pharmacy settings' : 'Pharmacy Settings'}
        desc="Manage pharmacy-specific profile, multiple drug licences, multiple pharmacists, public website & QR, preferences, and account security."
      />

      <div className="space-y-6">
        {/* PHARMACY-SPECIFIC SETTINGS */}
        {activePharmacy && (
          <div className="grid gap-5 lg:grid-cols-2">
            {/* 1. Pharmacy Profile */}
            <Card className="flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {activePharmacy.logoUrl || activePharmacy.profileImage?.dataUrl ? (
                      <img
                        src={activePharmacy.logoUrl ?? activePharmacy.profileImage?.dataUrl}
                        alt={activePharmacy.name}
                        className="h-10 w-10 rounded-xl border border-[#dce6e1] bg-white object-cover"
                      />
                    ) : (
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                        <Store size={19} />
                      </span>
                    )}
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                        Pharmacy Setting
                      </div>
                      <h2 className="font-bold text-[#123b33]">Pharmacy Profile</h2>
                    </div>
                  </div>
                  {completeness && <Badge tone="teal">{completeness.percentage}% complete</Badge>}
                </div>

                <dl className="mt-4 grid gap-2.5 rounded-xl bg-[#f7faf8] p-3.5 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-400">Pharmacy name</dt>
                    <dd className="font-semibold text-[#123b33]">{activePharmacy.name}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Assigned ID & slug (locked)</dt>
                    <dd className="truncate font-mono font-semibold text-brand-700">
                      {activePharmacy.id} · /{activePharmacy.slug}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-400">Address</dt>
                    <dd className="text-[#123b33]">
                      {[
                        activePharmacy.address,
                        activePharmacy.city,
                        activePharmacy.district,
                        activePharmacy.state,
                        activePharmacy.pinCode,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Logo status</dt>
                    <dd className="font-medium text-[#123b33]">
                      {activePharmacy.logoUrl || activePharmacy.profileImage
                        ? 'Uploaded'
                        : 'Not uploaded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Map coordinates</dt>
                    <dd className="font-medium text-[#123b33]">
                      {activePharmacy.latitude && activePharmacy.longitude
                        ? `${activePharmacy.latitude}, ${activePharmacy.longitude}`
                        : 'Not set'}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#eef3f1] pt-3.5">
                <Link href="/admin/profile">
                  <Btn size="sm" secondary>
                    <Edit3 size={14} /> Edit Profile
                  </Btn>
                </Link>
              </div>
            </Card>

            {/* 2. Drug Licences — Multiple Licences Support */}
            <Card className="flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                      <FileCheck2 size={19} />
                    </span>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                        Multiple Records Supported
                      </div>
                      <h2 className="font-bold text-[#123b33]">Drug Licences</h2>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone="slate">
                      {licenses.length} licence{licenses.length === 1 ? '' : 's'}
                    </Badge>
                    {expiredLicCount > 0 && <Badge tone="rose">{expiredLicCount} expired</Badge>}
                    {expiringLicCount > 0 && <Badge tone="amber">{expiringLicCount} expiring</Badge>}
                  </div>
                </div>

                <div className="mt-4 space-y-2 rounded-xl bg-[#f7faf8] p-3.5 text-xs">
                  {licenses.length === 0 ? (
                    <p className="py-2 text-center text-slate-500">
                      No drug licences recorded for this pharmacy yet.
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                      {licenses.map((lic) => {
                        const badge = getLicenseBadge(lic);
                        return (
                          <div
                            key={lic.id}
                            className="rounded-lg border border-[#e5eeea] bg-white p-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#123b33]">
                                {lic.licenseNumber}
                              </span>
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                              <span>
                                {lic.licenseType}
                                {(lic.holderName || activePharmacy.licenseHolderName)
                                  ? ` · Holder: ${lic.holderName || activePharmacy.licenseHolderName}`
                                  : ''}
                              </span>
                              <span>
                                {lic.expiryDate ? `Valid till ${formatDate(lic.expiryDate)}` : 'No expiry date'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="border-t border-[#e5eeea] pt-2 text-[11px] text-slate-500">
                    Documents uploaded:{' '}
                    <strong className="text-[#123b33]">
                      {docsUploadedCount} / {licenses.length}
                    </strong>
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#eef3f1] pt-3.5">
                <Link href="/admin/license">
                  <Btn size="sm" secondary>
                    <Plus size={14} /> Add / Manage Licences
                  </Btn>
                </Link>
              </div>
            </Card>

            {/* 3. Pharmacist Information — Multiple Pharmacists Support */}
            <Card className="flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                      <UserRound size={19} />
                    </span>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                        Multiple Records Supported
                      </div>
                      <h2 className="font-bold text-[#123b33]">Pharmacist Information</h2>
                    </div>
                  </div>
                  <Badge tone="slate">
                    {pharmacists.length} pharmacist{pharmacists.length === 1 ? '' : 's'}
                  </Badge>
                </div>

                <div className="mt-4 space-y-2 rounded-xl bg-[#f7faf8] p-3.5 text-xs">
                  {pharmacists.length === 0 ? (
                    <p className="py-2 text-center text-slate-500">
                      No pharmacists appointed for this pharmacy yet.
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                      {pharmacists.map((ph) => {
                        const phPhotoSrc = !brokenPhPhotoIds[ph.id]
                          ? ph.photoUrl || ph.photo?.dataUrl || null
                          : null;
                        return (
                          <div
                            key={ph.id}
                            className="flex items-center gap-3 rounded-lg border border-[#e5eeea] bg-white p-2.5"
                          >
                            {phPhotoSrc ? (
                              <img
                                src={phPhotoSrc}
                                alt={ph.fullName}
                                onError={() =>
                                  setBrokenPhPhotoIds((prev) => ({ ...prev, [ph.id]: true }))
                                }
                                className="h-10 w-10 shrink-0 rounded-lg border border-[#d5e0db] bg-white object-cover"
                              />
                            ) : (
                              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
                                <UserRound size={17} />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="truncate font-semibold text-[#123b33]">
                                  {ph.fullName}
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {ph.isPrimary && <Badge tone="teal">Primary</Badge>}
                                  <Badge tone={ph.status === 'active' ? 'green' : 'slate'}>
                                    {ph.status === 'active' ? 'Public / Active' : 'Inactive'}
                                  </Badge>
                                </div>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span className="truncate">
                                  Reg: {ph.registrationNumber} · {ph.qualification}
                                </span>
                                <span>{phPhotoSrc ? 'Photo uploaded' : 'No photo'}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#eef3f1] pt-3.5">
                <Link href="/admin/pharmacists">
                  <Btn size="sm" secondary>
                    <Plus size={14} /> Add / Manage Pharmacists
                  </Btn>
                </Link>
              </div>
            </Card>

            {/* 4. Public Website & QR */}
            <Card className="flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                      <Globe size={19} />
                    </span>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
                        Pharmacy Setting
                      </div>
                      <h2 className="font-bold text-[#123b33]">Public Website & QR</h2>
                    </div>
                  </div>
                  <Badge dot tone={activePharmacy.website.isPublished ? 'green' : 'amber'}>
                    {activePharmacy.website.isPublished ? 'Enabled' : 'Disabled'}
                  </Badge>
                </div>

                <div className="mt-4 space-y-3 rounded-xl bg-[#f7faf8] p-3.5">
                  <div className="flex items-center gap-3">
                    <div className="shrink-0 rounded-lg border border-[#dce6e1] bg-white p-1.5">
                      <QrCodeSvg value={publicUrl} size={62} />
                    </div>
                    <div className="min-w-0 flex-1 text-xs">
                      <div className="text-slate-400">Public pharmacy URL</div>
                      <div className="mt-0.5 truncate font-semibold text-brand-700">
                        {publicUrl}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyUrl(publicUrl)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#d5e0db] bg-white px-2 py-1 text-[11px] font-semibold text-[#123b33] hover:bg-brand-50"
                        >
                          {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
                          {copiedUrl ? 'Copied' : 'Copy URL'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadQr(publicUrl, activePharmacy.slug)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#d5e0db] bg-white px-2 py-1 text-[11px] font-semibold text-[#123b33] hover:bg-brand-50"
                        >
                          <Download size={12} /> QR PNG
                        </button>
                      </div>
                    </div>
                  </div>

                  <Switch
                    disabled={togglingWebsite}
                    checked={activePharmacy.website.isPublished}
                    onChange={handleToggleWebsitePublished}
                    label="Enable public pharmacy website"
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#eef3f1] pt-3.5">
                <Link href="/admin/qr">
                  <Btn size="sm" variant="ghost">
                    <QrCode size={14} /> Preview QR & Standee
                  </Btn>
                </Link>
                <Link href="/admin/website">
                  <Btn size="sm" secondary>
                    <Edit3 size={14} /> Configure Website
                  </Btn>
                </Link>
              </div>
            </Card>
          </div>
        )}

        {/* Dedicated Images Section (Pharmacy Logo & Store Photograph only) */}
        {activePharmacy && (
          <PharmacyImagesCard
            pharmacy={activePharmacy}
            isSupabaseProvider={session?.provider === 'supabase'}
            canUpdate={can('profile.update')}
            isSuperAdmin={isRealSuperAdmin}
            onUpdated={refreshWorkspace}
            onAudit={async (summary, entityId) => {
              await logAction({
                pharmacyId: activePharmacy.id,
                action: 'profile.updated',
                module: 'profile',
                entityType: 'pharmacy',
                entityId,
                summary,
              });
            }}
          />
        )}

        {/* 5. Inventory & Contact Preferences (pharmacy-scoped only) */}
        {pharmacyPrefs && (
          <Card>
            <div className="mb-4 flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-brand-600" />
              <h2 className="font-bold text-[#123b33]">
                Inventory & contact preferences ({activePharmacy?.name})
              </h2>
            </div>
            <form onSubmit={handleSavePharmacy} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Default stock unit">
                  <Select
                    value={pharmacyPrefs.defaultUnit}
                    onChange={(e) =>
                      setPharmacyPrefs((p) => (p ? { ...p, defaultUnit: e.target.value } : p))
                    }
                  >
                    <option value="Strips">Strips</option>
                    <option value="Tablets">Tablets</option>
                    <option value="Capsules">Capsules</option>
                    <option value="Bottles">Bottles</option>
                    <option value="Boxes">Boxes</option>
                    <option value="Pieces">Pieces</option>
                    <option value="Units">Units</option>
                  </Select>
                </Field>
                <Field
                  label="Default low-stock threshold"
                  hint="Internal alert level (default 5)"
                >
                  <Input
                    type="number"
                    min={0}
                    value={pharmacyPrefs.lowStockThreshold}
                    onChange={(e) =>
                      setPharmacyPrefs((p) =>
                        p ? { ...p, lowStockThreshold: Number(e.target.value) } : p,
                      )
                    }
                  />
                </Field>
                <Field label="Timezone">
                  <Select
                    value={pharmacyPrefs.timezone}
                    onChange={(e) =>
                      setPharmacyPrefs((p) => (p ? { ...p, timezone: e.target.value } : p))
                    }
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="UTC">UTC</option>
                    <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                  </Select>
                </Field>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <Switch
                  checked={pharmacyPrefs.publicContactPhoneVisible}
                  onChange={(v) =>
                    setPharmacyPrefs((p) =>
                      p ? { ...p, publicContactPhoneVisible: v } : p,
                    )
                  }
                  label="Public phone visibility"
                  description="Show contact phone on public pharmacy page."
                />
                <Switch
                  checked={pharmacyPrefs.publicContactEmailVisible}
                  onChange={(v) =>
                    setPharmacyPrefs((p) =>
                      p ? { ...p, publicContactEmailVisible: v } : p,
                    )
                  }
                  label="Public email visibility"
                  description="Show contact email on public pharmacy page."
                />
              </div>

              {/* Notification features visible but disabled until delivery infrastructure is configured */}
              <div className="space-y-3 rounded-xl border border-dashed border-[#d5e0db] bg-[#fafcfb] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                    <Bell size={13} /> Automated email notifications
                  </div>
                  <Badge tone="slate">Coming soon · Not configured</Badge>
                </div>
                <p className="text-[11px] text-slate-500">
                  Low-stock status calculations already work inside the portal. Automated email
                  alerts require configured delivery infrastructure and remain disabled until then.
                </p>
                <Field label="Notification email">
                  <Input
                    disabled
                    type="email"
                    value={pharmacyPrefs.notificationEmail}
                    placeholder="Not configured yet"
                  />
                </Field>
                <div className="grid gap-3 md:grid-cols-2">
                  <Switch
                    disabled
                    checked={false}
                    onChange={() => {}}
                    label="Low-stock email alerts"
                    description="Not configured yet."
                  />
                  <Switch
                    disabled
                    checked={false}
                    onChange={() => {}}
                    label="Licence expiry email alerts"
                    description="Not configured yet."
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Btn type="submit" loading={savingPharmacy}>
                  Save preferences
                </Btn>
              </div>
            </form>
          </Card>
        )}

        {/* 6. Account & Security */}
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound size={18} className="text-brand-600" />
              <h2 className="font-bold text-[#123b33]">Account & security</h2>
            </div>
            <Link href="/admin/audit">
              <Btn size="sm" secondary>
                <History size={14} /> View Activity Logs
              </Btn>
            </Link>
          </div>

          <form onSubmit={handleChangePassword} className="grid gap-4 md:grid-cols-3">
            <Field label="Current password" error={pwErrors.currentPassword} required>
              <div className="relative">
                <Input
                  type={showCurrentPw ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="pr-10"
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm((f) => ({ ...f, currentPassword: e.target.value }))}
                />
                <button
                  type="button"
                  aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                  aria-pressed={showCurrentPw}
                  onClick={() => setShowCurrentPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  {showCurrentPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            <Field
              label="New password"
              error={pwErrors.newPassword}
              hint="Minimum 8 characters"
              required
            >
              <div className="relative">
                <Input
                  type={showNewPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  className="pr-10"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))}
                />
                <button
                  type="button"
                  aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                  aria-pressed={showNewPw}
                  onClick={() => setShowNewPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            <Field label="Confirm new password" error={pwErrors.confirmPassword} required>
              <div className="relative">
                <Input
                  type={showConfirmPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  className="pr-10"
                  value={pwForm.confirmPassword}
                  onChange={(e) => setPwForm((f) => ({ ...f, confirmPassword: e.target.value }))}
                />
                <button
                  type="button"
                  aria-label={
                    showConfirmPw ? 'Hide confirm new password' : 'Show confirm new password'
                  }
                  aria-pressed={showConfirmPw}
                  onClick={() => setShowConfirmPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            <div className="flex justify-end md:col-span-3">
              <Btn type="submit" loading={savingPw}>
                Update password
              </Btn>
            </div>
          </form>

          <form
            onSubmit={handleSaveAccount}
            className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#eef3f1] pt-5"
          >
            <div className="flex-1 min-w-[240px]">
              <Switch
                checked={accountPrefs.compactTables}
                onChange={(v) =>
                  setAccountPrefs((p) => (p ? { ...p, compactTables: v } : p))
                }
                label="Compact table layout"
                description="Individual display preference saved for your account."
              />
            </div>
            <Btn type="submit" secondary loading={savingAccount}>
              <User size={15} /> Save display preference
            </Btn>
          </form>
        </Card>

        {/* PLATFORM-LEVEL SETTINGS (Super Admin only, never exposed to pharmacy owners) */}
        {isRealSuperAdmin && effectiveRole?.id === 'super_admin' && (
          <Card>
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck size={18} className="text-brand-600" />
              <h2 className="font-bold text-[#123b33]">Platform configuration (Super Admin)</h2>
            </div>
            <dl className="grid gap-4 rounded-xl bg-[#f7faf8] p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-slate-400">Public Website URL</dt>
                <dd className="mt-0.5 break-all font-mono font-semibold text-[#123b33]">
                  {PLATFORM_URLS.publicWebsiteUrl}
                </dd>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Customer-facing website base domain (read-only).
                </p>
              </div>
              <div>
                <dt className="text-slate-400">Admin Portal URL</dt>
                <dd className="mt-0.5 break-all font-mono font-semibold text-[#123b33]">
                  {PLATFORM_URLS.adminPortalUrl}
                </dd>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Admin workspace base domain (read-only).
                </p>
              </div>
              <div>
                <dt className="text-slate-400">Authentication model</dt>
                <dd className="mt-0.5 font-semibold text-[#123b33]">
                  Role-based user accounts
                </dd>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Access is restricted to each owner&apos;s assigned pharmacy.
                </p>
              </div>
              <div>
                <dt className="text-slate-400">Email notifications</dt>
                <dd className="mt-0.5">
                  <Badge tone="slate">Not configured</Badge>
                </dd>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Requires platform delivery provider setup.
                </p>
              </div>
            </dl>
          </Card>
        )}

        {/* Development-only reset tool (strictly hidden in production, to owners, and on Supabase) */}
        {showDevTools && (
          <Card className="border-amber-200/80 bg-[#fffdf8]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <div className="mb-2 flex items-center gap-2 text-amber-800">
                  <Database size={18} />
                  <h2 className="font-bold">Development tools (Super Admin · Dev only)</h2>
                </div>
                <p className="text-xs leading-5 text-slate-600">
                  Hidden automatically in production and when connected to Supabase. Resetting
                  restores only local browser demo collections (<code>pharmacomply:*</code>).
                </p>
                <div className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                  <ShieldAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                  <span>This action can never delete real Supabase pharmacy records.</span>
                </div>
              </div>
              <Btn variant="danger" onClick={() => setResetOpen(true)}>
                <RotateCcw size={15} /> Reset demo data
              </Btn>
            </div>
          </Card>
        )}
      </div>

      {showDevTools && (
        <ConfirmDialog
          open={resetOpen}
          onClose={() => setResetOpen(false)}
          onConfirm={handleResetDemo}
          loading={resetting}
          title="Reset all demo data?"
          confirmLabel="Reset to defaults"
          message="This clears all local edits and restores the initial seeded dataset. Your current login session will stay active."
        />
      )}
    </>
  );
}

export default function SettingsPage() {
  return (
    <PermissionGuard required={['settings.manage']}>
      <SettingsContent />
    </PermissionGuard>
  );
}
