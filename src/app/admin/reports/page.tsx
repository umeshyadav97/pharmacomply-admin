'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import { AnimatedNumber } from '@/components/animated-number';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { useToast } from '@/components/toast-provider';
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  LoadingState,
  Modal,
  Select,
  StatCard,
  Title,
} from '@/components/ui';
import { repositories } from '@/lib/repositories';
import { daysUntil, formatDate } from '@/lib/utils';

interface ReportPharmacy {
  id: string;
  name: string;
  slug: string;
  pharmacyType: 'retail' | 'hospital';
  isActive: boolean;
  address: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  openingHours: string;
  about: string;
  licenseHolderName: string;
  isPublished: boolean;
  visibility: string;
  legacyLicenseNumber: string;
  legacyLicenseExpiry: string | null;
  stockPublication: {
    status: string;
    frequency: string;
    lastPublishedAt: string | null;
    nextDueAt: string | null;
  } | null;
}

interface ReportMedicine {
  id: string;
  pharmacyId: string;
  category: string;
  isPublic: boolean;
  status: 'in_stock' | 'low_stock' | 'out_of_stock';
}

interface ReportLicense {
  id: string;
  pharmacyId: string;
  licenseNumber: string;
  licenseType: string;
  issuingAuthority: string;
  expiryDate: string | null;
  retentionFeeDueDate: string | null;
  verifiedStatus: string;
}

interface ReportPharmacist {
  id: string;
  pharmacyId: string;
  fullName: string;
  registrationNumber: string;
  qualification: string;
  isPrimary: boolean;
  isActive: boolean;
}

interface ReportOwner {
  id: string;
  fullName: string;
  pharmacyId: string | null;
  status: 'active' | 'inactive' | 'revoked';
}

type AlertCategory =
  | 'expired'
  | 'expiring_soon'
  | 'retention_due'
  | 'verification_pending'
  | 'missing_info';

interface ComplianceAlert {
  id: string;
  pharmacyId: string;
  pharmacyName: string;
  licenseNumber: string;
  licenseType: string;
  category: AlertCategory;
  reason: string;
  relevantDate: string | null;
  verifiedStatus: string;
}

interface CompletenessResult {
  percentage: number;
  checks: Array<{ label: string; ok: boolean }>;
}

function computeRequiredProfileCompleteness(
  pharmacy: ReportPharmacy,
  pharmacyLicenses: ReportLicense[],
  pharmacyPharmacists: ReportPharmacist[],
): CompletenessResult {
  const hasLicenseInfo =
    pharmacyLicenses.some((l) => Boolean(l.licenseNumber.trim())) ||
    Boolean(pharmacy.legacyLicenseNumber.trim());
  const hasAppointedPharmacist = pharmacyPharmacists.some(
    (ph) => ph.isActive && Boolean(ph.fullName.trim()) && Boolean(ph.registrationNumber.trim()),
  );
  const hasPublicProfileInfo =
    Boolean(pharmacy.openingHours.trim()) && Boolean(pharmacy.about.trim());

  const checks: Array<{ label: string; ok: boolean }> = [
    { label: 'Pharmacy name', ok: Boolean(pharmacy.name.trim()) },
    { label: 'Pharmacy address', ok: Boolean(pharmacy.address.trim()) },
    { label: 'Contact number', ok: Boolean(pharmacy.phone.trim()) },
    { label: 'Drug licence information', ok: hasLicenseInfo },
    { label: 'Licence holder information', ok: Boolean(pharmacy.licenseHolderName.trim()) },
    { label: 'Appointed pharmacist information', ok: hasAppointedPharmacist },
    { label: 'Required public profile information', ok: hasPublicProfileInfo },
  ];

  const completed = checks.filter((c) => c.ok).length;
  return {
    percentage: Math.round((completed / checks.length) * 100),
    checks,
  };
}

function buildLicenceAlerts(
  pharmacy: ReportPharmacy,
  pharmacyLicenses: ReportLicense[],
): ComplianceAlert[] {
  const records: ReportLicense[] =
    pharmacyLicenses.length > 0
      ? pharmacyLicenses
      : [
          {
            id: `legacy-${pharmacy.id}`,
            pharmacyId: pharmacy.id,
            licenseNumber: pharmacy.legacyLicenseNumber,
            licenseType: 'Drug Licence',
            issuingAuthority: pharmacy.legacyLicenseNumber ? 'Recorded' : '',
            expiryDate: pharmacy.legacyLicenseExpiry,
            retentionFeeDueDate: null,
            verifiedStatus: pharmacy.legacyLicenseNumber ? 'pending' : 'pending',
          },
        ];

  const alerts: ComplianceAlert[] = [];

  for (const lic of records) {
    const numberMissing = !lic.licenseNumber.trim();
    const authorityMissing = !lic.issuingAuthority.trim();

    if (numberMissing || authorityMissing) {
      alerts.push({
        id: `${lic.id}-missing`,
        pharmacyId: pharmacy.id,
        pharmacyName: pharmacy.name,
        licenseNumber: lic.licenseNumber || 'Not provided',
        licenseType: lic.licenseType || 'Drug Licence',
        category: 'missing_info',
        reason: numberMissing
          ? 'Missing licence number'
          : 'Missing issuing authority',
        relevantDate: lic.expiryDate,
        verifiedStatus: lic.verifiedStatus,
      });
      continue;
    }

    // Never assume a licence is expired when expiryDate / valid_until is null.
    const expiryDays = lic.expiryDate ? daysUntil(lic.expiryDate) : null;
    if (expiryDays !== null && expiryDays < 0) {
      alerts.push({
        id: `${lic.id}-expired`,
        pharmacyId: pharmacy.id,
        pharmacyName: pharmacy.name,
        licenseNumber: lic.licenseNumber,
        licenseType: lic.licenseType,
        category: 'expired',
        reason: `Expired ${Math.abs(expiryDays)} day${Math.abs(expiryDays) === 1 ? '' : 's'} ago`,
        relevantDate: lic.expiryDate,
        verifiedStatus: lic.verifiedStatus,
      });
      continue;
    }

    if (expiryDays !== null && expiryDays <= 60) {
      alerts.push({
        id: `${lic.id}-soon`,
        pharmacyId: pharmacy.id,
        pharmacyName: pharmacy.name,
        licenseNumber: lic.licenseNumber,
        licenseType: lic.licenseType,
        category: 'expiring_soon',
        reason: `Expires in ${expiryDays} day${expiryDays === 1 ? '' : 's'}`,
        relevantDate: lic.expiryDate,
        verifiedStatus: lic.verifiedStatus,
      });
      continue;
    }

    // Consider applicable retention-fee due date for perpetual licences.
    const retentionDays = lic.retentionFeeDueDate ? daysUntil(lic.retentionFeeDueDate) : null;
    if (retentionDays !== null && retentionDays <= 60) {
      alerts.push({
        id: `${lic.id}-retention`,
        pharmacyId: pharmacy.id,
        pharmacyName: pharmacy.name,
        licenseNumber: lic.licenseNumber,
        licenseType: lic.licenseType,
        category: 'retention_due',
        reason:
          retentionDays < 0
            ? `Retention fee overdue (${Math.abs(retentionDays)}d)`
            : `Retention fee due in ${retentionDays}d`,
        relevantDate: lic.retentionFeeDueDate,
        verifiedStatus: lic.verifiedStatus,
      });
      continue;
    }

    if (lic.verifiedStatus !== 'verified') {
      alerts.push({
        id: `${lic.id}-pending`,
        pharmacyId: pharmacy.id,
        pharmacyName: pharmacy.name,
        licenseNumber: lic.licenseNumber,
        licenseType: lic.licenseType,
        category: 'verification_pending',
        reason: 'Verification pending',
        relevantDate: lic.expiryDate,
        verifiedStatus: lic.verifiedStatus,
      });
    }
  }

  return alerts;
}

function getPharmacyLicenceBadge(
  alerts: ComplianceAlert[],
  licenses: ReportLicense[],
): { label: string; tone: 'green' | 'amber' | 'rose' | 'slate' } {
  if (alerts.some((a) => a.category === 'expired')) {
    return { label: 'Expired', tone: 'rose' };
  }
  if (alerts.some((a) => a.category === 'expiring_soon')) {
    return { label: 'Due soon', tone: 'amber' };
  }
  if (alerts.some((a) => a.category === 'retention_due')) {
    return { label: 'Retention due', tone: 'amber' };
  }
  if (alerts.some((a) => a.category === 'missing_info')) {
    return { label: 'Missing info', tone: 'rose' };
  }
  if (alerts.some((a) => a.category === 'verification_pending')) {
    return { label: 'Pending', tone: 'slate' };
  }
  if (licenses.length > 0 && licenses.every((l) => l.verifiedStatus === 'verified')) {
    return { label: 'Verified', tone: 'green' };
  }
  return { label: 'Active', tone: 'green' };
}

function formatPct(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function ReportsContent() {
  const toast = useToast();
  const { session, pharmacies: localPharmacies, setActivePharmacyId, dataRevision } = useWorkspace();
  const localPharmaciesRef = useRef(localPharmacies);
  localPharmaciesRef.current = localPharmacies;

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dataSource, setDataSource] = useState<'supabase' | 'local'>('local');

  const [reportPharmacies, setReportPharmacies] = useState<ReportPharmacy[]>([]);
  const [medicines, setMedicines] = useState<ReportMedicine[]>([]);
  const [licenses, setLicenses] = useState<ReportLicense[]>([]);
  const [pharmacists, setPharmacists] = useState<ReportPharmacist[]>([]);
  const [owners, setOwners] = useState<ReportOwner[]>([]);

  const [categoryPharmacyFilter, setCategoryPharmacyFilter] = useState<string>('all');
  const [selectedPharmacyId, setSelectedPharmacyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch('/api/admin/reports');
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          pharmacies?: ReportPharmacy[];
          medicines?: ReportMedicine[];
          licenses?: ReportLicense[];
          pharmacists?: ReportPharmacist[];
          owners?: ReportOwner[];
        };
        if (!res.ok) {
          throw new Error(body.error || 'Unable to load reports from Supabase.');
        }
        setDataSource('supabase');
        setReportPharmacies(body.pharmacies ?? []);
        setMedicines(body.medicines ?? []);
        setLicenses(body.licenses ?? []);
        setPharmacists(body.pharmacists ?? []);
        setOwners(body.owners ?? []);
      } else {
        const currentPharmacies = localPharmaciesRef.current;
        const [meds, ownersList, licenseLists, pharmacistLists] = await Promise.all([
          repositories.medicines.listAll(),
          repositories.users.listOwners(),
          Promise.all(currentPharmacies.map((p) => repositories.licenses.listByPharmacy(p.id))),
          Promise.all(currentPharmacies.map((p) => repositories.pharmacists.listByPharmacy(p.id))),
        ]);

        setDataSource('local');
        setReportPharmacies(
          currentPharmacies.map((p) => ({
            id: p.id,
            name: p.name,
            slug: p.slug,
            pharmacyType: p.pharmacyType ?? 'retail',
            isActive: p.isActive,
            address: p.address,
            city: p.city,
            state: p.state,
            phone: p.phone,
            email: p.email,
            openingHours: p.openingHours,
            about: p.about,
            licenseHolderName: p.licenseHolderName ?? '',
            isPublished: p.website.isPublished,
            visibility: p.website.visibility,
            legacyLicenseNumber: p.license.licenseNumber,
            legacyLicenseExpiry: p.license.expiryDate || null,
            stockPublication: p.stockPublication ?? null,
          })),
        );
        setMedicines(
          meds.map((m) => ({
            id: m.id,
            pharmacyId: m.pharmacyId,
            category: m.category?.trim() || '',
            isPublic: m.isPublic,
            status: m.status,
          })),
        );
        const flatLicenses: ReportLicense[] = licenseLists.flat().map((l) => ({
          id: l.id,
          pharmacyId: l.pharmacyId,
          licenseNumber: l.licenseNumber,
          licenseType: l.licenseType,
          issuingAuthority: l.issuingAuthority,
          expiryDate: l.expiryDate || null,
          retentionFeeDueDate: null,
          verifiedStatus: l.verifiedStatus,
        }));
        setLicenses(flatLicenses);
        setPharmacists(
          pharmacistLists.flat().map((ph) => ({
            id: ph.id,
            pharmacyId: ph.pharmacyId,
            fullName: ph.fullName,
            registrationNumber: ph.registrationNumber,
            qualification: ph.qualification,
            isPrimary: ph.isPrimary,
            isActive: ph.status === 'active',
          })),
        );
        setOwners(
          ownersList.map((o) => ({
            id: o.id,
            fullName: o.fullName,
            pharmacyId: o.pharmacyId,
            status: o.status,
          })),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load analytics.';
      setLoadFailed(true);
      toast.error('Reports could not be loaded', msg);
    } finally {
      setLoading(false);
    }
  }, [session?.provider, toast]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const perPharmacy = useMemo(() => {
    return reportPharmacies.map((pharmacy) => {
      const pMeds = medicines.filter((m) => m.pharmacyId === pharmacy.id);
      const pLicenses = licenses.filter((l) => l.pharmacyId === pharmacy.id);
      const pPharmacists = pharmacists.filter((ph) => ph.pharmacyId === pharmacy.id);
      const owner = owners.find((o) => o.pharmacyId === pharmacy.id);
      const completeness = computeRequiredProfileCompleteness(
        pharmacy,
        pLicenses,
        pPharmacists,
      );
      const alerts = buildLicenceAlerts(pharmacy, pLicenses);
      const licenceBadge = getPharmacyLicenceBadge(alerts, pLicenses);

      const inStock = pMeds.filter((m) => m.status === 'in_stock').length;
      const lowStock = pMeds.filter((m) => m.status === 'low_stock').length;
      const outOfStock = pMeds.filter((m) => m.status === 'out_of_stock').length;
      const publicCount = pMeds.filter((m) => m.isPublic).length;

      return {
        pharmacy,
        ownerName: owner?.fullName ?? 'Unassigned',
        totalMeds: pMeds.length,
        publicMeds: publicCount,
        inStock,
        lowStock,
        outOfStock,
        completeness,
        licenses: pLicenses,
        pharmacists: pPharmacists,
        alerts,
        licenceBadge,
      };
    });
  }, [reportPharmacies, medicines, licenses, pharmacists, owners]);

  const activePharmaciesCount = useMemo(
    () => reportPharmacies.filter((p) => p.isActive).length,
    [reportPharmacies],
  );
  const inactivePharmaciesCount = reportPharmacies.length - activePharmaciesCount;

  // Count ACTIVE pharmacies (not individual medicines) with at least one low/out-of-stock record.
  const stockAttentionPharmacies = useMemo(
    () =>
      perPharmacy
        .filter((row) => row.pharmacy.isActive && (row.lowStock > 0 || row.outOfStock > 0))
        .sort((a, b) => b.outOfStock - a.outOfStock || b.lowStock - a.lowStock),
    [perPharmacy],
  );

  const allLicenceAlerts = useMemo(
    () =>
      perPharmacy
        .flatMap((row) => row.alerts)
        .sort((a, b) => {
          const order: Record<AlertCategory, number> = {
            expired: 0,
            retention_due: 1,
            expiring_soon: 2,
            missing_info: 3,
            verification_pending: 4,
          };
          return order[a.category] - order[b.category];
        }),
    [perPharmacy],
  );

  const alertCounts = useMemo(
    () => ({
      expired: allLicenceAlerts.filter((a) => a.category === 'expired').length,
      dueSoon: allLicenceAlerts.filter(
        (a) => a.category === 'expiring_soon' || a.category === 'retention_due',
      ).length,
      pending: allLicenceAlerts.filter(
        (a) => a.category === 'verification_pending' || a.category === 'missing_info',
      ).length,
    }),
    [allLicenceAlerts],
  );

  const activeOwnersCount = owners.filter((o) => o.status === 'active').length;
  const suspendedOwnersCount = owners.filter((o) => o.status !== 'active').length;

  // Medicine category composition by percentage across selected pharmacy scope.
  const scopedMedicines = useMemo(
    () =>
      categoryPharmacyFilter === 'all'
        ? medicines
        : medicines.filter((m) => m.pharmacyId === categoryPharmacyFilter),
    [medicines, categoryPharmacyFilter],
  );

  const categoryBreakdown = useMemo(() => {
    const total = scopedMedicines.length;
    if (total === 0) return [];
    const map = new Map<string, number>();
    let otherCount = 0;

    for (const m of scopedMedicines) {
      const cat = m.category.trim();
      if (!cat || cat.toLowerCase() === 'other' || cat.toLowerCase() === 'uncategorised') {
        otherCount += 1;
      } else {
        map.set(cat, (map.get(cat) ?? 0) + 1);
      }
    }

    const sorted = Array.from(map.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count);

    const topCategories = sorted.slice(0, 6);
    const tailCount = sorted.slice(6).reduce((sum, x) => sum + x.count, 0) + otherCount;

    const result = topCategories.map((item) => ({
      ...item,
      percentage: (item.count / total) * 100,
    }));

    if (tailCount > 0) {
      result.push({
        category: 'Other',
        count: tailCount,
        percentage: (tailCount / total) * 100,
      });
    }

    return result;
  }, [scopedMedicines]);

  const selectedRow = useMemo(
    () => perPharmacy.find((r) => r.pharmacy.id === selectedPharmacyId) ?? null,
    [perPharmacy, selectedPharmacyId],
  );

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading && reportPharmacies.length === 0) return <LoadingState label="Computing reports..." />;

  return (
    <>
      <Title
        eyebrow="Super Admin"
        title="Reports & Analytics"
        desc="Actionable pharmacy inventory, profile completeness, compliance alerts, and owner account overview."
        action={
          loadFailed ? (
            <Btn size="sm" secondary disabled={loading} onClick={() => void load()}>
              <RefreshCw size={14} /> {loading ? 'Retrying...' : 'Retry'}
            </Btn>
          ) : undefined
        }
      />

      {loadFailed && reportPharmacies.length === 0 && (
        <Card className="mb-5">
          <EmptyState
            icon={<AlertTriangle size={24} />}
            title="Reports unavailable"
            description="Could not load analytics data right now. Use Retry to try again manually."
            action={
              <Btn size="sm" secondary disabled={loading} onClick={() => void load()}>
                <RefreshCw size={14} /> {loading ? 'Retrying...' : 'Retry'}
              </Btn>
            }
          />
        </Card>
      )}

      {/* 4 Top Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total pharmacies"
          value={reportPharmacies.length}
          hint={`${activePharmaciesCount} active · ${inactivePharmaciesCount} inactive`}
          icon={<Building2 size={20} />}
        />

        <button
          type="button"
          onClick={() => scrollToSection('stock-attention')}
          className="block rounded-2xl text-left transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="Pharmacies needing stock attention"
            value={stockAttentionPharmacies.length}
            hint="Pharmacies with low or unavailable medicines."
            badge="View →"
            icon={<AlertTriangle size={20} />}
            tone={stockAttentionPharmacies.length > 0 ? 'amber' : 'brand'}
          />
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('licence-alerts')}
          className="block rounded-2xl text-left transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="Licence & compliance alerts"
            value={allLicenceAlerts.length}
            hint={`${alertCounts.expired} expired · ${alertCounts.dueSoon} due soon · ${alertCounts.pending} pending`}
            badge="Review →"
            icon={<ShieldAlert size={20} />}
            tone={allLicenceAlerts.length > 0 ? 'rose' : 'brand'}
          />
        </button>

        <StatCard
          label="Owner accounts"
          value={owners.length}
          hint={`${activeOwnersCount} active · ${suspendedOwnersCount} suspended`}
          icon={<Users size={20} />}
          tone="blue"
        />
      </div>

      {/* Main Inventory Table + Medicines by Category */}
      <div className="mt-6 grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card className="!p-0 overflow-hidden">
          <div className="border-b border-[#eaf1ed] px-5 py-4">
            <h2 className="font-bold text-[#123b33]">Pharmacy inventory & compliance</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Click any pharmacy row to open its detailed report. Profile completeness reflects required public fields only.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] text-left text-sm">
              <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Pharmacy</th>
                  <th className="px-3 py-3">Total</th>
                  <th className="px-3 py-3">In stock</th>
                  <th className="px-3 py-3">Low</th>
                  <th className="px-3 py-3">Out</th>
                  <th className="px-3 py-3" title="Profile completeness based on required public fields">
                    Profile
                  </th>
                  <th className="px-4 py-3">Licence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {perPharmacy.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-500">
                      No pharmacies registered yet.
                    </td>
                  </tr>
                ) : (
                  perPharmacy.map((row) => (
                    <tr
                      key={row.pharmacy.id}
                      onClick={() => setSelectedPharmacyId(row.pharmacy.id)}
                      className="cursor-pointer transition-colors hover:bg-[#f4f8f6]"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <b className="text-[#123b33]">{row.pharmacy.name}</b>
                          {!row.pharmacy.isActive && <Badge tone="slate">Inactive</Badge>}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          /{row.pharmacy.slug} · {row.ownerName}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 font-semibold text-[#123b33]">{row.totalMeds}</td>
                      <td className="px-3 py-3.5 font-medium text-emerald-700">{row.inStock}</td>
                      <td className="px-3 py-3.5 font-medium text-amber-700">{row.lowStock}</td>
                      <td className="px-3 py-3.5 font-medium text-rose-700">{row.outOfStock}</td>
                      <td className="px-3 py-3.5 text-xs font-semibold text-[#123b33]">
                        {row.completeness.percentage}%
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={row.licenceBadge.tone}>{row.licenceBadge.label}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-[#123b33]">Medicines by category</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Inventory composition (% of {scopedMedicines.length} medicine records, not stock availability).
              </p>
            </div>
            <div className="w-full sm:w-44">
              <Select
                aria-label="Filter medicines by category pharmacy scope"
                value={categoryPharmacyFilter}
                onChange={(e) => setCategoryPharmacyFilter(e.target.value)}
                className="!py-1.5 text-xs"
              >
                <option value="all">All pharmacies</option>
                {reportPharmacies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="mt-5 space-y-3.5">
            {categoryBreakdown.length === 0 ? (
              <div className="rounded-xl bg-[#f7faf8] p-6 text-center text-xs text-slate-500">
                No medicine records in the selected scope.
              </div>
            ) : (
              categoryBreakdown.map(({ category, count, percentage }) => (
                <div key={category}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-semibold text-[#123b33]">{category}</span>
                    <span className="shrink-0 text-slate-500">
                      {count} · <strong className="text-[#123b33]">{formatPct(percentage)}</strong>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[#e9f1ee]">
                    <div
                      className="h-full rounded-full bg-brand-600"
                      style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
          {scopedMedicines.length > 0 && (
            <p className="mt-4 text-[11px] text-slate-400">
              {scopedMedicines.filter((m) => m.isPublic).length} publicly published out of{' '}
              {scopedMedicines.length} total medicine records in this scope.
            </p>
          )}
        </Card>
      </div>

      {/* Compact Actionable Sections */}
      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <div id="stock-attention" className="scroll-mt-24">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-[#123b33]">Pharmacies Needing Stock Attention</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Active pharmacies with low-stock or out-of-stock medicines
                </p>
              </div>
              <Badge tone={stockAttentionPharmacies.length > 0 ? 'amber' : 'green'}>
                {stockAttentionPharmacies.length} active
              </Badge>
            </div>

            <div className="mt-4 space-y-2.5">
              {stockAttentionPharmacies.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 size={22} />}
                  title="No active stock issues"
                  description="All active pharmacies currently have sufficient stock across listed medicines."
                />
              ) : (
                stockAttentionPharmacies.map((row) => (
                  <div
                    key={row.pharmacy.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6eeea] p-3.5"
                  >
                    <div className="min-w-0">
                      <b className="block truncate text-sm text-[#123b33]">
                        {row.pharmacy.name}
                      </b>
                      <p className="mt-0.5 text-xs text-slate-500">
                        <span className="font-semibold text-amber-700">
                          {row.lowStock} low-stock medicine{row.lowStock === 1 ? '' : 's'}
                        </span>{' '}
                        ·{' '}
                        <span className="font-semibold text-rose-700">
                          {row.outOfStock} out-of-stock medicine{row.outOfStock === 1 ? '' : 's'}
                        </span>
                      </p>
                    </div>
                    <Btn
                      size="sm"
                      secondary
                      onClick={() => setSelectedPharmacyId(row.pharmacy.id)}
                    >
                      View pharmacy report
                    </Btn>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <div id="licence-alerts" className="scroll-mt-24">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-[#123b33]">Licence & Compliance Alerts</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Expired, due soon, retention fee due, missing info, or pending verification
                </p>
              </div>
              <Badge tone={allLicenceAlerts.length > 0 ? 'rose' : 'green'}>
                {allLicenceAlerts.length} alerts
              </Badge>
            </div>

            <div className="mt-4 space-y-2.5">
              {allLicenceAlerts.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 size={22} />}
                  title="No licence alerts"
                  description="All recorded pharmacy licences are verified and up to date."
                />
              ) : (
                allLicenceAlerts.map((alert) => {
                  const tone =
                    alert.category === 'expired' || alert.category === 'missing_info'
                      ? 'rose'
                      : alert.category === 'expiring_soon' || alert.category === 'retention_due'
                        ? 'amber'
                        : 'slate';
                  return (
                    <div
                      key={alert.id}
                      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#e6eeea] p-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="truncate text-sm text-[#123b33]">{alert.pharmacyName}</b>
                          <Badge tone={tone}>{alert.reason}</Badge>
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {alert.licenseNumber} · {alert.licenseType}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span>
                            Date: {alert.relevantDate ? formatDate(alert.relevantDate) : 'No expiry date'}
                          </span>
                          <span>·</span>
                          <span>
                            Verification:{' '}
                            <strong className="text-slate-600">
                              {alert.verifiedStatus === 'verified' ? 'Verified' : 'Pending / unverified'}
                            </strong>
                          </span>
                        </div>
                      </div>
                      <Btn
                        size="sm"
                        secondary
                        onClick={() => setSelectedPharmacyId(alert.pharmacyId)}
                      >
                        View details
                      </Btn>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Detailed Pharmacy Report Modal */}
      <Modal
        open={Boolean(selectedRow)}
        onClose={() => setSelectedPharmacyId(null)}
        title={selectedRow ? `${selectedRow.pharmacy.name} — Report` : 'Pharmacy report'}
        subtitle={
          selectedRow
            ? `/${selectedRow.pharmacy.slug} · Owner: ${selectedRow.ownerName} · ${
                selectedRow.pharmacy.isActive ? 'Active' : 'Inactive'
              }`
            : undefined
        }
        maxWidth="max-w-2xl"
        footer={
          selectedRow && (
            <>
              <Btn secondary onClick={() => setSelectedPharmacyId(null)}>
                Close
              </Btn>
              <Link
                href="/admin/inventory"
                onClick={() => setActivePharmacyId(selectedRow.pharmacy.id)}
              >
                <Btn>
                  <ExternalLink size={15} /> Open Medicine Management
                </Btn>
              </Link>
            </>
          )
        }
      >
        {selectedRow && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#f7faf8] p-3">
                <div className="text-[11px] text-slate-500">Total records</div>
                <div className="mt-1 text-xl font-bold text-[#123b33]">
                  <AnimatedNumber value={selectedRow.totalMeds} />
                </div>
                <div className="text-[10px] text-slate-400">
                  {selectedRow.publicMeds} published
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 p-3">
                <div className="text-[11px] text-emerald-700">Available</div>
                <div className="mt-1 text-xl font-bold text-emerald-800">
                  <AnimatedNumber value={selectedRow.inStock} />
                </div>
              </div>
              <div className="rounded-xl bg-amber-50/70 p-3">
                <div className="text-[11px] text-amber-800">Limited stock</div>
                <div className="mt-1 text-xl font-bold text-amber-900">
                  <AnimatedNumber value={selectedRow.lowStock} />
                </div>
              </div>
              <div className="rounded-xl bg-rose-50/70 p-3">
                <div className="text-[11px] text-rose-700">Out of stock</div>
                <div className="mt-1 text-xl font-bold text-rose-800">
                  <AnimatedNumber value={selectedRow.outOfStock} />
                </div>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Profile completeness ({selectedRow.completeness.percentage}%)
                </h3>
                <span className="text-[11px] text-slate-400">
                  Required public fields only (not government certification)
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {selectedRow.completeness.checks.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center gap-2 rounded-lg border border-[#e7eeeb] px-3 py-2 text-xs"
                  >
                    {item.ok ? (
                      <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle size={14} className="shrink-0 text-rose-500" />
                    )}
                    <span className={item.ok ? 'text-[#123b33]' : 'text-slate-500'}>
                      {item.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                Licence & compliance status
              </h3>
              {selectedRow.alerts.length === 0 ? (
                <div className="rounded-xl bg-emerald-50/60 p-3 text-xs text-emerald-800">
                  No open compliance alerts for this pharmacy.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedRow.alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e7eeeb] px-3 py-2 text-xs"
                    >
                      <div>
                        <b className="text-[#123b33]">{alert.licenseNumber}</b>
                        <span className="ml-2 text-slate-500">{alert.licenseType}</span>
                      </div>
                      <Badge
                        tone={
                          alert.category === 'expired' || alert.category === 'missing_info'
                            ? 'rose'
                            : alert.category === 'expiring_soon' ||
                                alert.category === 'retention_due'
                              ? 'amber'
                              : 'slate'
                        }
                      >
                        {alert.reason}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

export default function ReportsPage() {
  return (
    <PermissionGuard superAdminOnly>
      <ReportsContent />
    </PermissionGuard>
  );
}
