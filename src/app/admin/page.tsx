"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCheck2,
  Package,
  PackageX,
  Plus,
  ShieldAlert,
  Store,
  Users,
} from "lucide-react";
import { AnimatedNumber } from "@/components/animated-number";
import { useWorkspace } from "@/components/auth-provider";
import { PermissionGuard } from "@/components/permission-guard";
import { useToast } from "@/components/toast-provider";
import {
  Badge,
  Btn,
  Card,
  Field,
  Input,
  LoadingState,
  Modal,
  Select,
  StatCard,
  Textarea,
  Title,
} from "@/components/ui";
import { repositories } from "@/lib/repositories";
import { Medicine, Pharmacy, PharmacyType, UserAccount } from "@/lib/types";
import {
  computeProfileCompleteness,
  daysUntil,
  formatAvailability,
  formatDate,
  getLicenseStatus,
  sanitizeSlugTyping,
  slugify,
} from "@/lib/utils";
import { validatePharmacyProfile, validatePharmacySlug } from "@/lib/validation/schemas";

function DashboardContent() {
  const toast = useToast();
  const {
    user,
    pharmacies,
    effectiveRole,
    activePharmacy,
    activePharmacyId,
    setActivePharmacyId,
    refreshWorkspace,
    logAction,
    isRealSuperAdmin,
    dataRevision,
  } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allMedicines, setAllMedicines] = useState<Medicine[]>([]);
  const [allOwners, setAllOwners] = useState<UserAccount[]>([]);

  const [addPharmacyOpen, setAddPharmacyOpen] = useState(false);
  const [phSlugManuallyEdited, setPhSlugManuallyEdited] = useState(false);
  const [phForm, setPhForm] = useState<{
    name: string;
    slug: string;
    pharmacyType: "" | PharmacyType;
    address: string;
    city: string;
    state: string;
    phone: string;
    email: string;
    openingHours: string;
    about: string;
  }>({
    name: "",
    slug: "",
    pharmacyType: "",
    address: "",
    city: "",
    state: "Uttar Pradesh",
    phone: "",
    email: "",
    openingHours: "Mon–Sat: 9:00 AM – 9:00 PM",
    about: "",
  });
  const [phErrors, setPhErrors] = useState<Record<string, string>>({});
  const [savingPh, setSavingPh] = useState(false);

  const normalizedPhSlug = phForm.slug.trim().replace(/-+$/, "").toLowerCase();
  const isPhSlugTaken = useMemo(() => {
    if (!normalizedPhSlug) return false;
    return pharmacies.some((p) => p.slug.toLowerCase() === normalizedPhSlug);
  }, [pharmacies, normalizedPhSlug]);

  const livePhSlugError = useMemo(() => {
    if (phErrors.slug) return phErrors.slug;
    if (!phForm.slug) return undefined;
    if (isPhSlugTaken) {
      return "This slug is already in use. Please choose a different slug.";
    }
    const formatError = validatePharmacySlug(phForm.slug.replace(/-+$/, ""));
    return formatError ?? undefined;
  }, [phErrors.slug, phForm.slug, isPhSlugTaken]);

  const isPlatformView = effectiveRole?.id === "super_admin";

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [meds, ownersList] = await Promise.all([
        isPlatformView
          ? repositories.medicines.listAll()
          : activePharmacyId
            ? repositories.medicines.listByPharmacy(activePharmacyId)
            : Promise.resolve([]),
        isPlatformView ? repositories.users.listOwners() : Promise.resolve([]),
      ]);
      setAllMedicines(meds);
      setAllOwners(ownersList);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unable to load dashboard data.";
      setLoadError(msg);
      toast.error("Dashboard load failed", msg);
    } finally {
      setLoading(false);
    }
  }, [isPlatformView, activePharmacyId, toast]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const pharmacyMedicines = useMemo(
    () =>
      activePharmacyId
        ? allMedicines.filter((m) => m.pharmacyId === activePharmacyId)
        : allMedicines,
    [allMedicines, activePharmacyId],
  );

  const lowStock = useMemo(
    () => pharmacyMedicines.filter((m) => m.status === "low_stock"),
    [pharmacyMedicines],
  );
  const outOfStock = useMemo(
    () => pharmacyMedicines.filter((m) => m.status === "out_of_stock"),
    [pharmacyMedicines],
  );

  const expiringLicenses = useMemo(
    () =>
      pharmacies
        .map((p) => ({
          pharmacy: p,
          status: getLicenseStatus(p.license.expiryDate),
          days: daysUntil(p.license.expiryDate),
        }))
        .filter((x) => x.status === "expired" || x.status === "expiring_soon"),
    [pharmacies],
  );

  const handleCreatePharmacy = async (e: FormEvent) => {
    e.preventDefault();
    if (!isRealSuperAdmin) return;
    const cleanedSlug = phForm.slug.trim().replace(/-+$/, "");
    const candidate = { ...phForm, slug: cleanedSlug };
    const parsed = validatePharmacyProfile(candidate);
    const nextErrors: Record<string, string> = parsed.success ? {} : { ...parsed.errors };

    if (phForm.pharmacyType !== "retail" && phForm.pharmacyType !== "hospital") {
      nextErrors.pharmacyType =
        "Select a pharmacy type (Retail Pharmacy or Hospital Pharmacy).";
    }

    if (
      cleanedSlug &&
      pharmacies.some((p) => p.slug.toLowerCase() === cleanedSlug.toLowerCase())
    ) {
      nextErrors.slug = "This slug is already in use. Please choose a different slug.";
    }

    if (
      Object.keys(nextErrors).length > 0 ||
      !parsed.success ||
      (phForm.pharmacyType !== "retail" && phForm.pharmacyType !== "hospital")
    ) {
      setPhErrors(nextErrors);
      if (cleanedSlug !== phForm.slug) {
        setPhForm((p) => ({ ...p, slug: cleanedSlug }));
      }
      return;
    }
    const selectedPharmacyType: PharmacyType = phForm.pharmacyType;
    setPhErrors({});
    setSavingPh(true);
    try {
      const created = await repositories.pharmacies.create(
        { ...parsed.data, pharmacyType: selectedPharmacyType },
        { actorRoleId: "super_admin" },
      );
      await logAction({
        pharmacyId: created.id,
        action: "pharmacy.created",
        module: "pharmacy",
        entityType: "pharmacy",
        entityId: created.id,
        summary: `Created ${selectedPharmacyType === "hospital" ? "hospital" : "retail"} pharmacy "${created.name}" (ID: ${created.id}, slug: /${created.slug}).`,
        newValue: {
          id: created.id,
          name: created.name,
          slug: created.slug,
          city: created.city,
          pharmacyType: selectedPharmacyType,
        },
      });
      await refreshWorkspace();
      setAddPharmacyOpen(false);
      setPhSlugManuallyEdited(false);
      setPhForm({
        name: "",
        slug: "",
        pharmacyType: "",
        address: "",
        city: "",
        state: "Uttar Pradesh",
        phone: "",
        email: "",
        openingHours: "Mon–Sat: 9:00 AM – 9:00 PM",
        about: "",
      });
      toast.success(
        "Pharmacy created",
        `${created.name} created. Next: create an owner account under Owners & Accounts.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error";
      if (message.toLowerCase().includes("slug")) {
        setPhErrors((prev) => ({ ...prev, slug: message }));
      }
      toast.error("Could not create pharmacy", message);
    } finally {
      setSavingPh(false);
    }
  };

  const togglePharmacyStatus = async (pharmacy: Pharmacy) => {
    if (!isRealSuperAdmin) return;
    const nextActive = !pharmacy.isActive;
    await repositories.pharmacies.setActive(
      pharmacy.id,
      nextActive,
      nextActive ? "active" : "suspended",
      { actorRoleId: "super_admin" },
    );
    await logAction({
      pharmacyId: pharmacy.id,
      action: nextActive ? "pharmacy.activated" : "pharmacy.suspended",
      module: "pharmacy",
      entityType: "pharmacy",
      entityId: pharmacy.id,
      summary: `${nextActive ? "Activated" : "Suspended"} ${pharmacy.name}.`,
      previousValue: { isActive: pharmacy.isActive },
      newValue: { isActive: nextActive },
    });
    await refreshWorkspace();
    toast.success(
      nextActive ? "Pharmacy activated" : "Pharmacy suspended",
      pharmacy.name,
    );
  };

  if (loading) return <LoadingState label="Loading dashboard..." />;

  const firstName = user?.fullName.split(" ")[0] ?? "there";

  // ---------------- SUPER ADMIN DASHBOARD ----------------
  if (isPlatformView) {
    const activeCount = pharmacies.filter((p) => p.isActive).length;

    return (
      <>
        <Title
          eyebrow="Platform Overview"
          title={`Welcome back, ${firstName}`}
          desc="Create pharmacies with assigned IDs and unique slugs, manage pharmacy owner accounts, and monitor compliance alerts."
          action={
            isRealSuperAdmin && (
              <Btn
                onClick={() => {
                  setPhSlugManuallyEdited(false);
                  setPhErrors({});
                  setAddPharmacyOpen(true);
                }}
              >
                <Plus size={16} /> Create pharmacy
              </Btn>
            )
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Total pharmacies"
            value={pharmacies.length}
            hint="Assigned tenant workspaces"
            icon={<Building2 size={20} />}
          />
          <StatCard
            label="Active pharmacies"
            value={activeCount}
            hint={`${pharmacies.length - activeCount} inactive or pending`}
            icon={<Store size={20} />}
          />
          <StatCard
            label="Pharmacy owners"
            value={allOwners.length}
            hint={`${allOwners.filter((u) => u.status === "active").length} active accounts`}
            icon={<Users size={20} />}
            tone="blue"
          />
          <StatCard
            label="Licence expiry alerts"
            value={expiringLicenses.length}
            hint="Expired or within 60 days"
            icon={<ShieldAlert size={20} />}
            tone={expiringLicenses.length > 0 ? "rose" : "brand"}
          />
        </div>

        <div className="mt-6 grid gap-5 xl:grid-cols-[1.6fr_1fr]">
          <Card className="!p-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eaf1ed] px-5 py-4">
              <div>
                <h2 className="font-bold text-[#123b33]">
                  Pharmacies & assigned slugs
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Switch active workspace or manage pharmacy onboarding status
                </p>
              </div>
              {isRealSuperAdmin && (
                <Link
                  href="/admin/users"
                  className="text-xs font-semibold text-brand-700 hover:underline"
                >
                  Manage owner accounts →
                </Link>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Pharmacy / ID / Slug</th>
                    <th className="px-5 py-3">Licence</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef3f1]">
                  {pharmacies.map((pharmacy) => {
                    const lic = getLicenseStatus(pharmacy.license.expiryDate);
                    const isSelected = pharmacy.id === activePharmacyId;
                    return (
                      <tr key={pharmacy.id} className="hover:bg-[#fafcfb]">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <b className="text-[#123b33]">{pharmacy.name}</b>
                            {isSelected && <Badge tone="teal">Selected</Badge>}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {pharmacy.id} · /{pharmacy.slug}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="text-xs font-medium text-slate-700">
                            {pharmacy.license.licenseNumber || "Not added"}
                          </div>
                          <div className="mt-0.5">
                            {lic === "expired" ? (
                              <Badge tone="rose">Expired</Badge>
                            ) : lic === "expiring_soon" ? (
                              <Badge tone="amber">Expiring soon</Badge>
                            ) : lic === "valid" ? (
                              <Badge tone="green">Valid</Badge>
                            ) : (
                              <Badge tone="slate">Pending</Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge
                            dot
                            tone={
                              pharmacy.isActive
                                ? "green"
                                : pharmacy.onboardingStatus === "pending_review"
                                  ? "amber"
                                  : "rose"
                            }
                          >
                            {pharmacy.onboardingStatus.replace("_", " ")}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Btn
                              size="sm"
                              secondary
                              onClick={() => {
                                setActivePharmacyId(pharmacy.id);
                                toast.info(
                                  "Workspace switched",
                                  `Now viewing ${pharmacy.name}`,
                                );
                              }}
                            >
                              Open
                            </Btn>
                            {isRealSuperAdmin && (
                              <Btn
                                size="sm"
                                variant="ghost"
                                onClick={() => togglePharmacyStatus(pharmacy)}
                              >
                                {pharmacy.isActive ? "Suspend" : "Activate"}
                              </Btn>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-[#123b33]">
                Licence expiry alerts
              </h2>
              <Badge tone={expiringLicenses.length ? "amber" : "green"}>
                {expiringLicenses.length} alerts
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Pharmacies needing drug licence renewal attention
            </p>
            <div className="mt-4 space-y-3">
              {expiringLicenses.length === 0 ? (
                <div className="rounded-xl bg-[#f4f8f6] p-4 text-xs text-slate-600">
                  All pharmacy licences are valid beyond 60 days.
                </div>
              ) : (
                expiringLicenses.map(({ pharmacy, status, days }) => (
                  <div
                    key={pharmacy.id}
                    className="rounded-xl border border-[#e7eeeb] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <b className="text-sm text-[#123b33]">
                          {pharmacy.name}
                        </b>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {pharmacy.license.licenseNumber ||
                            "No licence number"}
                        </div>
                      </div>
                      <Badge tone={status === "expired" ? "rose" : "amber"}>
                        {days !== null && days < 0
                          ? `Expired ${Math.abs(days)}d ago`
                          : `${days}d left`}
                      </Badge>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-xs">
                      <span className="text-slate-400">
                        Expiry: {formatDate(pharmacy.license.expiryDate)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePharmacyId(pharmacy.id)}
                        className="font-semibold text-brand-700 hover:underline"
                      >
                        Review →
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <Modal
          open={addPharmacyOpen}
          onClose={() => setAddPharmacyOpen(false)}
          title="Create pharmacy"
          subtitle="Creates the pharmacy record with an auto-generated UUID and unique public slug. Assign an owner later under Owners & Accounts."
          footer={
            <>
              <Btn secondary onClick={() => setAddPharmacyOpen(false)}>
                Cancel
              </Btn>
              <Btn loading={savingPh} disabled={isPhSlugTaken} onClick={handleCreatePharmacy}>
                Create pharmacy
              </Btn>
            </>
          }
        >
          <form
            onSubmit={handleCreatePharmacy}
            className="grid gap-4 sm:grid-cols-2"
          >
            <Field label="Pharmacy name" error={phErrors.name} required>
              <Input
                value={phForm.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setPhForm((p) => ({
                    ...p,
                    name,
                    slug: phSlugManuallyEdited ? p.slug : slugify(name),
                  }));
                  if (phErrors.slug && !phSlugManuallyEdited) {
                    setPhErrors((prev) => ({ ...prev, slug: "" }));
                  }
                }}
                placeholder="e.g. Jha Medical"
              />
            </Field>
            <Field
              label="Unique public slug"
              error={livePhSlugError}
              hint={`Lowercase letters, numbers, and hyphens only`}
              required
            >
              <Input
                value={phForm.slug}
                onChange={(e) => {
                  setPhSlugManuallyEdited(true);
                  setPhForm((p) => ({
                    ...p,
                    slug: sanitizeSlugTyping(e.target.value),
                  }));
                  if (phErrors.slug) {
                    setPhErrors((prev) => ({ ...prev, slug: "" }));
                  }
                }}
                onBlur={() => {
                  const trimmed = slugify(phForm.slug);
                  if (trimmed !== phForm.slug) {
                    setPhForm((p) => ({ ...p, slug: trimmed }));
                  }
                }}
                placeholder="jha-medical"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </Field>
            <Field
              label="Pharmacy Type"
              error={phErrors.pharmacyType}
              required
              className="sm:col-span-2"
            >
              <Select
                value={phForm.pharmacyType}
                onChange={(e) => {
                  const nextType = e.target.value as "" | PharmacyType;
                  setPhForm((p) => ({ ...p, pharmacyType: nextType }));
                  if (phErrors.pharmacyType) {
                    setPhErrors((prev) => ({ ...prev, pharmacyType: "" }));
                  }
                }}
                aria-label="Pharmacy Type"
              >
                <option value="">Select pharmacy type...</option>
                <option value="retail">Retail Pharmacy</option>
                <option value="hospital">Hospital Pharmacy</option>
              </Select>
            </Field>
            <Field
              label="Address"
              error={phErrors.address}
              required
              className="sm:col-span-2"
            >
              <Input
                value={phForm.address}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, address: e.target.value }))
                }
                placeholder="Street address"
              />
            </Field>
            <Field label="City" error={phErrors.city} required>
              <Input
                value={phForm.city}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, city: e.target.value }))
                }
              />
            </Field>
            <Field label="State" error={phErrors.state} required>
              <Input
                value={phForm.state}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, state: e.target.value }))
                }
              />
            </Field>
            <Field label="Phone" error={phErrors.phone} required>
              <Input
                value={phForm.phone}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, phone: e.target.value }))
                }
                placeholder="+91 90000 00000"
              />
            </Field>
            <Field label="Email" error={phErrors.email} required>
              <Input
                type="email"
                value={phForm.email}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, email: e.target.value }))
                }
                placeholder="info@pharmacy.example"
              />
            </Field>
            <Field
              label="Opening hours"
              error={phErrors.openingHours}
              required
              className="sm:col-span-2"
            >
              <Input
                value={phForm.openingHours}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, openingHours: e.target.value }))
                }
              />
            </Field>
            <Field label="About" className="sm:col-span-2">
              <Textarea
                value={phForm.about}
                onChange={(e) =>
                  setPhForm((p) => ({ ...p, about: e.target.value }))
                }
                placeholder="Short pharmacy overview"
              />
            </Field>
          </form>
        </Modal>
      </>
    );
  }

  // ---------------- PHARMACY OWNER DASHBOARD ----------------
  if (!activePharmacy) {
    return (
      <Card className="p-10 text-center">
        <Store size={28} className="mx-auto text-brand-600" />
        <h2 className="mt-3 text-lg font-bold text-[#123b33]">
          No pharmacy assigned
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Contact the PharmaComply Super Admin to assign a pharmacy to your
          owner account.
        </p>
      </Card>
    );
  }

  const completeness = computeProfileCompleteness(activePharmacy);
  const licStatus = getLicenseStatus(activePharmacy.license.expiryDate);
  const licDays = daysUntil(activePharmacy.license.expiryDate);
  const inStockCount = pharmacyMedicines.filter(
    (m) => m.status === "in_stock",
  ).length;
  const attentionItems = [...outOfStock, ...lowStock];
  const hasLicenseMissing = completeness.missing.some((m) =>
    m.toLowerCase().includes("licence"),
  );
  const hasProfileMissing = completeness.missing.some(
    (m) => !m.toLowerCase().includes("licence"),
  );
  const profileTargetHref =
    !hasProfileMissing && hasLicenseMissing
      ? "/admin/license"
      : "/admin/profile";

  return (
    <>
      <Title
        eyebrow={`Pharmacy Owner · ${activePharmacy.id}`}
        title={`Good morning, ${firstName}`}
        desc={`Overview for ${activePharmacy.name} (/${activePharmacy.slug}).`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {loadError && (
              <Btn size="sm" secondary disabled={loading} onClick={() => void load()}>
                {loading ? "Retrying..." : "Retry"}
              </Btn>
            )}
            <Badge
              dot
              tone={activePharmacy.website.isPublished ? "green" : "amber"}
              className="px-3 py-1.5"
            >
              {activePharmacy.website.isPublished
                ? "Public page published"
                : "Public page draft"}
            </Badge>
          </div>
        }
      />

      {/* 1. Clickable Medicine Statistics */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          href="/admin/inventory"
          aria-label={`View all ${pharmacyMedicines.length} medicines`}
          className="group block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="Total medicines"
            value={pharmacyMedicines.length}
            hint={`${pharmacyMedicines.filter((m) => m.isPublic).length} publicly visible`}
            badge="View all →"
            icon={<Package size={20} />}
          />
        </Link>
        <Link
          href="/admin/inventory?status=in_stock"
          aria-label={`View ${inStockCount} in-stock medicines`}
          className="group block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="In-stock medicines"
            value={inStockCount}
            hint="Above low-stock threshold"
            badge="Filter →"
            icon={<CheckCircle2 size={20} />}
          />
        </Link>
        <Link
          href="/admin/inventory?status=low_stock"
          aria-label={`View ${lowStock.length} low-stock medicines`}
          className="group block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="Low-stock medicines"
            value={lowStock.length}
            hint="At or below threshold"
            badge="Restock →"
            icon={<AlertTriangle size={20} />}
            tone={lowStock.length > 0 ? "amber" : "brand"}
          />
        </Link>
        <Link
          href="/admin/inventory?status=out_of_stock"
          aria-label={`View ${outOfStock.length} out-of-stock medicines`}
          className="group block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <StatCard
            label="Out-of-stock medicines"
            value={outOfStock.length}
            hint="Needs immediate restock"
            badge="View →"
            icon={<PackageX size={20} />}
            tone={outOfStock.length > 0 ? "rose" : "brand"}
          />
        </Link>
      </div>

      {/* 2. Responsive Two-Column Main Content */}
      <div className="mt-6 grid gap-5 lg:grid-cols-[1.45fr_1fr]">
        {/* Left: Inventory Attention */}
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-[#123b33]">
                  Inventory Attention
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Low-stock and out-of-stock medicines — click any item to edit
                  stock
                </p>
              </div>
              <Link
                href="/admin/inventory"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                View All <ArrowRight size={13} />
              </Link>
            </div>

            <div className="mt-4 space-y-2.5">
              {attentionItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/50 px-6 py-10 text-center">
                  <CheckCircle2 size={28} className="text-emerald-600" />
                  <p className="mt-2 text-sm font-bold text-[#123b33]">
                    All medicines are in stock
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    No low-stock or out-of-stock items need attention right now.
                  </p>
                </div>
              ) : (
                attentionItems.slice(0, 6).map((item) => (
                  <Link
                    key={item.id}
                    href={`/admin/inventory?edit=${encodeURIComponent(item.id)}`}
                    className="group grid grid-cols-1 items-center gap-3 rounded-xl border border-[#e4ece8] bg-white p-3.5 transition hover:border-brand-300 hover:bg-brand-50/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="truncate text-sm text-[#123b33] group-hover:text-brand-700">
                          {item.name}
                        </b>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Available:{" "}
                        <strong className="text-[#123b33]">
                          {item.stock} {item.unit}
                        </strong>
                      </div>
                    </div>
                    <div className="flex items-center justify-start sm:justify-center">
                      {item.category?.trim() ? (
                        <Badge tone="slate">{item.category.trim()}</Badge>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Badge
                        dot
                        tone={item.status === "out_of_stock" ? "rose" : "amber"}
                      >
                        {formatAvailability(item.status)}
                      </Badge>
                      <ArrowRight
                        size={15}
                        className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                      />
                    </div>
                  </Link>
                ))
              )}
              {attentionItems.length > 6 && (
                <div className="pt-1 text-center">
                  <Link
                    href="/admin/inventory?status=low_stock"
                    className="text-xs font-semibold text-brand-700 hover:underline"
                  >
                    +{attentionItems.length - 6} more items needing restock →
                  </Link>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right: Profile Completion + Drug Licence Status */}
        <div className="space-y-5">
          {/* 3. Profile Completion */}
          <Link
            href={profileTargetHref}
            aria-label={`Profile completion ${completeness.percentage}% — open settings to complete missing fields`}
            className="block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Card className="transition hover:border-brand-300">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-[#123b33]">
                    Profile Completion
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Calculated from saved pharmacy details
                  </p>
                </div>
                <span className="text-2xl font-bold text-brand-700">
                  <AnimatedNumber value={completeness.percentage} suffix="%" />
                </span>
              </div>

              <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[#e9f1ee]">
                <div
                  className="h-full rounded-full bg-brand-600 transition-[width] duration-700 ease-out"
                  style={{ width: `${completeness.percentage}%` }}
                />
              </div>

              {completeness.missing.length > 0 ? (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Missing information ({completeness.missing.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {completeness.missing.map((field) => (
                      <Badge key={field} tone="amber">
                        {field}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
                  <CheckCircle2 size={15} /> All profile and licence fields are
                  complete.
                </div>
              )}

              <div className="mt-4 flex items-center justify-between border-t border-[#eef3f1] pt-3 text-xs font-semibold text-brand-700">
                <span>
                  {profileTargetHref === "/admin/license"
                    ? "Complete licence details"
                    : "Complete profile settings"}
                </span>
                <ArrowRight size={14} />
              </div>
            </Card>
          </Link>

          {/* 4. Drug Licence Status */}
          <Card>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-700">
                  <FileCheck2 size={18} />
                </span>
                <div>
                  <h2 className="font-bold text-[#123b33]">
                    Drug Licence Status
                  </h2>
                  <p className="text-xs text-slate-500">
                    Compliance & renewal tracking
                  </p>
                </div>
              </div>
              {licStatus === "expired" ? (
                <Badge dot tone="rose">
                  Expired
                </Badge>
              ) : licStatus === "expiring_soon" ? (
                <Badge dot tone="amber">
                  Expiring soon
                </Badge>
              ) : licStatus === "valid" ? (
                <Badge dot tone="green">
                  Valid
                </Badge>
              ) : (
                <Badge tone="slate">Pending</Badge>
              )}
            </div>

            <dl className="mt-4 space-y-2.5 rounded-xl bg-[#f7faf8] p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Licence number</dt>
                <dd className="font-semibold text-[#123b33]">
                  {activePharmacy.license.licenseNumber || "Not set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Expiry date</dt>
                <dd className="font-semibold text-[#123b33]">
                  {formatDate(activePharmacy.license.expiryDate)}
                </dd>
              </div>
              {licDays !== null && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Days remaining</dt>
                  <dd
                    className={`font-semibold ${
                      licDays < 0
                        ? "text-rose-700"
                        : licDays <= 60
                          ? "text-amber-700"
                          : "text-emerald-700"
                    }`}
                  >
                    {licDays < 0
                      ? `${Math.abs(licDays)} days overdue`
                      : `${licDays} days`}
                  </dd>
                </div>
              )}
            </dl>

            {(licStatus === "expired" || licStatus === "expiring_soon") && (
              <div
                className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-xs ${
                  licStatus === "expired"
                    ? "border-rose-200 bg-rose-50 text-rose-800"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  {licStatus === "expired"
                    ? "Your drug licence has expired. Upload a renewed licence document immediately."
                    : `Your drug licence expires in ${licDays} day${licDays === 1 ? "" : "s"}. Start your renewal now.`}
                </span>
              </div>
            )}

            <div className="mt-4">
              <Link href="/admin/license" className="block">
                <Btn secondary className="w-full">
                  <FileCheck2 size={15} /> Manage Licence
                </Btn>
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function DashboardPage() {
  return (
    <PermissionGuard required={["dashboard.view"]}>
      <DashboardContent />
    </PermissionGuard>
  );
}
