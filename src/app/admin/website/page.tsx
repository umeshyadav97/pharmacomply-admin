'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Globe,
  MapPin,
  Package,
  Phone,
  QrCode,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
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
import { getPharmacyPublicUrl } from '@/lib/public-url';
import { repositories } from '@/lib/repositories';
import {
  Pharmacist,
  PharmacyType,
  StockPublicationInfo,
  WebsiteSettings,
} from '@/lib/types';
import {
  diffObjects,
  formatDateTime,
  sanitizeSlugTyping,
  slugify,
} from '@/lib/utils';
import { validatePharmacySlug } from '@/lib/validation/schemas';

interface PharmacyInfoFormState {
  publicUrlSlug: string;
  isPublished: boolean;
  visibility: WebsiteSettings['visibility'];
  qrHeadline: string;
  showLicenseInfo: boolean;
  showLicenseBadge: boolean;
  showLicenseHolder: boolean;
  showLicenseAddress: boolean;
  showPharmacistInfo: boolean;
  showPublicContact: boolean;
  showOpeningHours: boolean;
  showMapLink: boolean;
}

interface StockDisplayFormState {
  showMedicineStock: boolean;
  showQuantities: boolean;
  showMedicineBrandName: boolean;
  showMedicineGenericName: boolean;
  showMedicineManufacturer: boolean;
  showLastStockUpdate: boolean;
  showStockPublicationInfo: boolean;
  showPtr: boolean;
  showPtc: boolean;
  showMrp: boolean;
}

const defaultPharmacyInfo: PharmacyInfoFormState = {
  publicUrlSlug: '',
  isPublished: false,
  visibility: 'private',
  qrHeadline: '',
  showLicenseInfo: true,
  showLicenseBadge: true,
  showLicenseHolder: false,
  showLicenseAddress: false,
  showPharmacistInfo: true,
  showPublicContact: true,
  showOpeningHours: true,
  showMapLink: false,
};

const defaultStockDisplay: StockDisplayFormState = {
  showMedicineStock: true,
  showQuantities: false,
  showMedicineBrandName: false,
  showMedicineGenericName: false,
  showMedicineManufacturer: false,
  showLastStockUpdate: true,
  showStockPublicationInfo: true,
  showPtr: false,
  showPtc: false,
  showMrp: false,
};

function pickPharmacyInfo(
  slug: string,
  w: Partial<WebsiteSettings> | null | undefined,
): PharmacyInfoFormState {
  return {
    publicUrlSlug: w?.publicUrlSlug || slug,
    isPublished: w?.isPublished ?? false,
    visibility: w?.visibility ?? 'private',
    qrHeadline: w?.qrHeadline ?? '',
    showLicenseInfo: w?.showLicenseInfo ?? true,
    showLicenseBadge: w?.showLicenseBadge ?? true,
    showLicenseHolder: w?.showLicenseHolder ?? false,
    showLicenseAddress: w?.showLicenseAddress ?? false,
    showPharmacistInfo: w?.showPharmacistInfo ?? true,
    showPublicContact: w?.showPublicContact ?? true,
    showOpeningHours: w?.showOpeningHours ?? true,
    showMapLink: w?.showMapLink ?? false,
  };
}

function pickStockDisplay(
  w: Partial<WebsiteSettings> | null | undefined,
): StockDisplayFormState {
  return {
    showMedicineStock: w?.showMedicineStock ?? true,
    showQuantities: w?.showQuantities ?? false,
    showMedicineBrandName: w?.showMedicineBrandName ?? false,
    showMedicineGenericName: w?.showMedicineGenericName ?? false,
    showMedicineManufacturer: w?.showMedicineManufacturer ?? false,
    showLastStockUpdate: w?.showLastStockUpdate ?? true,
    showStockPublicationInfo: w?.showStockPublicationInfo ?? true,
    showPtr: w?.showPtr ?? false,
    showPtc: w?.showPtc ?? false,
    showMrp: w?.showMrp ?? false,
  };
}

function calculateNextDueDate(publication: StockPublicationInfo | null): string | null {
  if (!publication) return null;
  if (publication.nextDueAt) return publication.nextDueAt;
  if (!publication.lastPublishedAt) return null;
  const base = new Date(publication.lastPublishedAt);
  if (Number.isNaN(base.getTime())) return null;
  const daysToAdd =
    publication.frequency === 'monthly'
      ? 30
      : publication.frequency === 'fortnightly'
        ? 14
        : 7;
  base.setDate(base.getDate() + daysToAdd);
  return base.toISOString();
}

function getPublicationBadge(status: StockPublicationInfo['status']): {
  label: string;
  tone: 'green' | 'amber' | 'rose' | 'slate';
} {
  switch (status) {
    case 'published':
      return { label: 'Published', tone: 'green' };
    case 'draft':
      return { label: 'Draft', tone: 'amber' };
    case 'overdue':
      return { label: 'Update overdue', tone: 'rose' };
    default:
      return { label: 'Not yet published', tone: 'slate' };
  }
}

function getVerificationDisplay(status?: string): {
  label: string;
  tone: 'green' | 'amber' | 'rose' | 'slate';
  isVerified: boolean;
} {
  if (status === 'verified') {
    return { label: 'Verified', tone: 'green', isVerified: true };
  }
  if (status === 'expiring_soon') {
    return { label: 'Expiring soon (unverified)', tone: 'amber', isVerified: false };
  }
  if (status === 'expired') {
    return { label: 'Expired', tone: 'rose', isVerified: false };
  }
  return { label: 'Pending verification', tone: 'slate', isVerified: false };
}

function WebsiteSettingsContent() {
  const toast = useToast();
  const {
    session,
    pharmacies,
    activePharmacy,
    activePharmacyId,
    can,
    isRealSuperAdmin,
    effectiveRole,
    refreshWorkspace,
    logAction,
  } = useWorkspace();

  const canManage = can('website.manage');
  const canEditSlug = isRealSuperAdmin && effectiveRole?.id === 'super_admin';

  const [baseUrl, setBaseUrl] = useState('https://pharmacomply.example/p');

  // Independent state & loading flags for each section so saving one never touches the other.
  const [pharmacyForm, setPharmacyForm] = useState<PharmacyInfoFormState>(defaultPharmacyInfo);
  const [savedPharmacyInfo, setSavedPharmacyInfo] =
    useState<PharmacyInfoFormState>(defaultPharmacyInfo);
  const [savingPharmacy, setSavingPharmacy] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);

  const [stockForm, setStockForm] = useState<StockDisplayFormState>(defaultStockDisplay);
  const [savedStockDisplay, setSavedStockDisplay] =
    useState<StockDisplayFormState>(defaultStockDisplay);
  const [savingStock, setSavingStock] = useState(false);

  const [copied, setCopied] = useState(false);
  const [primaryPharmacist, setPrimaryPharmacist] = useState<Pharmacist | null>(null);
  const [serverPublication, setServerPublication] = useState<StockPublicationInfo | null>(null);
  const [publishingStock, setPublishingStock] = useState<'publish' | 'unpublish' | null>(null);
  const [serverHospitalFlag, setServerHospitalFlag] = useState<boolean | null>(null);
  const [serverPharmacyType, setServerPharmacyType] = useState<PharmacyType | null>(null);
  const [classificationChoice, setClassificationChoice] = useState<PharmacyType>('retail');
  const [confirmClassificationOpen, setConfirmClassificationOpen] = useState(false);
  const [savingClassification, setSavingClassification] = useState(false);
  const [hospitalPricingWarning, setHospitalPricingWarning] = useState<string | null>(null);

  // Track which pharmacy has been loaded so saving one section doesn't clobber the other's pending edits.
  const loadedPharmacyIdRef = useRef<string | null>(null);

  useEffect(() => {
    repositories.settings.getDefaultSiteBaseUrl().then(setBaseUrl);
  }, []);

  // Load both sections independently when switching pharmacies / opening the page.
  useEffect(() => {
    if (!activePharmacy || !activePharmacyId) return;
    if (loadedPharmacyIdRef.current === activePharmacyId) return;

    loadedPharmacyIdRef.current = activePharmacyId;
    let active = true;

    setSlugError(null);
    setHospitalPricingWarning(null);
    const initialType: PharmacyType =
      activePharmacy.pharmacyType === 'hospital' ? 'hospital' : 'retail';
    setClassificationChoice(initialType);
    setServerPharmacyType(null);
    const initialPharmacyInfo = pickPharmacyInfo(activePharmacy.slug, activePharmacy.website);
    const initialStockDisplay = pickStockDisplay(activePharmacy.website);
    setPharmacyForm(initialPharmacyInfo);
    setSavedPharmacyInfo(initialPharmacyInfo);
    setStockForm(initialStockDisplay);
    setSavedStockDisplay(initialStockDisplay);

    repositories.pharmacists.listByPharmacy(activePharmacyId).then((list) => {
      if (!active) return;
      const primary =
        list.find((p) => p.status === 'active' && p.isPrimary) ??
        list.find((p) => p.status === 'active') ??
        null;
      setPrimaryPharmacist(primary);
    });

    if (session?.provider === 'supabase') {
      fetch(`/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/website`)
        .then(async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as {
            pharmacyType?: 'retail' | 'hospital';
            requiresHospitalPriceDisclosure?: boolean;
            pharmacyInfo?: Partial<WebsiteSettings> | null;
            stockDisplay?: Partial<WebsiteSettings> | null;
            stockPublication?: StockPublicationInfo | null;
          };
        })
        .then((payload) => {
          if (!active || !payload) return;
          const loadedType: PharmacyType =
            payload.pharmacyType === 'hospital' ? 'hospital' : 'retail';
          setServerPharmacyType(loadedType);
          setClassificationChoice(loadedType);
          setServerHospitalFlag(
            payload.pharmacyType === 'hospital' ||
              Boolean(payload.requiresHospitalPriceDisclosure),
          );
          setServerPublication(payload.stockPublication ?? null);

          if (payload.pharmacyInfo) {
            const loadedInfo = pickPharmacyInfo(activePharmacy.slug, payload.pharmacyInfo);
            setPharmacyForm(loadedInfo);
            setSavedPharmacyInfo(loadedInfo);
          }
          if (payload.stockDisplay) {
            const loadedStock = pickStockDisplay(payload.stockDisplay);
            setStockForm(loadedStock);
            setSavedStockDisplay(loadedStock);
          }
        })
        .catch(() => {
          // Non-fatal fallback to activePharmacy initial state.
        });
    } else {
      setServerHospitalFlag(null);
      setServerPublication(null);
    }

    return () => {
      active = false;
    };
  }, [activePharmacy, activePharmacyId, session?.provider]);

  const isPharmacyDirty = useMemo(
    () => JSON.stringify(pharmacyForm) !== JSON.stringify(savedPharmacyInfo),
    [pharmacyForm, savedPharmacyInfo],
  );
  const isStockDirty = useMemo(
    () => JSON.stringify(stockForm) !== JSON.stringify(savedStockDisplay),
    [stockForm, savedStockDisplay],
  );

  const currentSavedPharmacyType: PharmacyType =
    serverPharmacyType ??
    (activePharmacy?.pharmacyType === 'hospital' ? 'hospital' : 'retail');
  const isClassificationDirty = classificationChoice !== currentSavedPharmacyType;

  const isHospitalPharmacy =
    serverHospitalFlag ??
    (currentSavedPharmacyType === 'hospital' ||
      Boolean(activePharmacy?.requiresHospitalPriceDisclosure));

  const stockPublication: StockPublicationInfo = useMemo(
    () =>
      serverPublication ??
      activePharmacy?.stockPublication ?? {
        status: 'unpublished',
        frequency: 'weekly',
        lastPublishedAt: null,
        nextDueAt: null,
      },
    [serverPublication, activePharmacy?.stockPublication],
  );

  const normalizedSlug = pharmacyForm.publicUrlSlug.trim().replace(/-+$/, '').toLowerCase();
  const isSlugTaken = useMemo(() => {
    if (!canEditSlug || !normalizedSlug || !activePharmacy) return false;
    return pharmacies.some(
      (p) => p.id !== activePharmacy.id && p.slug.toLowerCase() === normalizedSlug,
    );
  }, [canEditSlug, normalizedSlug, pharmacies, activePharmacy]);

  const liveSlugError = useMemo(() => {
    if (slugError) return slugError;
    if (!canEditSlug || !pharmacyForm.publicUrlSlug) return undefined;
    if (isSlugTaken) {
      return 'This slug is already in use. Please choose a different slug.';
    }
    return validatePharmacySlug(pharmacyForm.publicUrlSlug.replace(/-+$/, '')) ?? undefined;
  }, [slugError, canEditSlug, pharmacyForm.publicUrlSlug, isSlugTaken]);

  if (!activePharmacy || !activePharmacyId) {
    return <LoadingState label="Loading website settings..." />;
  }

  const publicUrl = getPharmacyPublicUrl(
    activePharmacy,
    normalizedSlug || activePharmacy.slug,
  );
  const verification = getVerificationDisplay(activePharmacy.license.verifiedStatus);
  const pubBadge = getPublicationBadge(stockPublication.status);
  const nextDueDate = calculateNextDueDate(stockPublication);

  const mapsLinkAvailable = Boolean(
    activePharmacy.googleMapsUrl?.trim() ||
      (activePharmacy.latitude?.trim() && activePharmacy.longitude?.trim()),
  );

  const enabledMedicineFields = [
    stockForm.showMedicineBrandName ? 'Brand' : null,
    stockForm.showMedicineGenericName ? 'Generic' : null,
    stockForm.showMedicineManufacturer ? 'Manufacturer' : null,
    stockForm.showLastStockUpdate ? 'Updated date' : null,
    stockForm.showStockPublicationInfo ? 'Publication info' : null,
  ].filter(Boolean) as string[];

  const enabledPriceFields = [
    stockForm.showPtr ? 'PTR' : null,
    stockForm.showPtc ? 'PTC' : null,
    stockForm.showMrp ? 'MRP' : null,
  ].filter(Boolean) as string[];

  const enabledContactFields = [
    pharmacyForm.showPublicContact ? 'Phone' : null,
    pharmacyForm.showOpeningHours ? 'Hours' : null,
    pharmacyForm.showMapLink ? 'Maps link' : null,
  ].filter(Boolean) as string[];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      toast.success('Copied', 'Public profile URL copied to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info('Copy URL', publicUrl);
    }
  };

  // Independent Save Handler 1: Pharmacy Information ONLY.
  const handleSavePharmacyInfo = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManage) return;

    const targetSlug = canEditSlug
      ? pharmacyForm.publicUrlSlug.trim().replace(/-+$/, '').toLowerCase()
      : activePharmacy.slug;

    if (canEditSlug) {
      const validationMsg = validatePharmacySlug(targetSlug);
      if (validationMsg) {
        setSlugError(validationMsg);
        return;
      }
      if (isSlugTaken) {
        setSlugError('This slug is already in use. Please choose a different slug.');
        return;
      }
    }

    setSlugError(null);
    setSavingPharmacy(true);

    const pharmacyInfoPayload: PharmacyInfoFormState = {
      publicUrlSlug: targetSlug,
      isPublished: pharmacyForm.isPublished,
      visibility: pharmacyForm.visibility,
      qrHeadline: pharmacyForm.qrHeadline.trim(),
      showLicenseInfo: pharmacyForm.showLicenseInfo,
      showLicenseBadge: pharmacyForm.showLicenseBadge,
      showLicenseHolder: pharmacyForm.showLicenseHolder,
      showLicenseAddress: pharmacyForm.showLicenseAddress,
      showPharmacistInfo: pharmacyForm.showPharmacistInfo,
      showPublicContact: pharmacyForm.showPublicContact,
      showOpeningHours: pharmacyForm.showOpeningHours,
      showMapLink: pharmacyForm.showMapLink,
    };

    try {
      if (session?.provider === 'supabase') {
        const res = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/website`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              section: 'pharmacy_info',
              ...pharmacyInfoPayload,
            }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          pharmacyInfo?: Partial<WebsiteSettings>;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Unable to save pharmacy information.');
        }
        const saved = pickPharmacyInfo(targetSlug, body.pharmacyInfo ?? pharmacyInfoPayload);
        setPharmacyForm(saved);
        setSavedPharmacyInfo(saved);
        await refreshWorkspace();
        toast.success(
          'Pharmacy information saved',
          'Stock display settings were left untouched.',
        );
      } else {
        const updated = await repositories.pharmacies.updateWebsite(
          activePharmacyId,
          pharmacyInfoPayload,
          {
            actorRoleId: canEditSlug ? 'super_admin' : 'pharmacy_owner',
            expectedPharmacyId: canEditSlug ? undefined : activePharmacyId,
          },
        );
        const diff = diffObjects(
          savedPharmacyInfo as unknown as Record<string, unknown>,
          pharmacyInfoPayload as unknown as Record<string, unknown>,
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'website.pharmacy_info_updated',
          module: 'website',
          entityType: 'pharmacy',
          entityId: activePharmacyId,
          summary: `Updated public pharmacy information (${updated.website.isPublished ? 'published' : 'unpublished'}, ${updated.website.visibility}).`,
          previousValue: diff?.previousValue ?? null,
          newValue: diff?.newValue ?? null,
        });
        const saved = pickPharmacyInfo(updated.slug, updated.website);
        setPharmacyForm(saved);
        setSavedPharmacyInfo(saved);
        await refreshWorkspace();
        toast.success(
          'Pharmacy information saved',
          'Stock display settings were left untouched.',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save pharmacy information.';
      if (msg.toLowerCase().includes('slug')) {
        setSlugError(msg);
      }
      toast.error('Pharmacy info save failed', msg);
    } finally {
      setSavingPharmacy(false);
    }
  };

  // Independent Save Handler 2: Medicine Stock Display ONLY.
  const handleSaveStockDisplay = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManage) return;

    setSavingStock(true);

    const stockPayload: StockDisplayFormState = {
      showMedicineStock: stockForm.showMedicineStock,
      showQuantities: stockForm.showQuantities,
      showMedicineBrandName: stockForm.showMedicineBrandName,
      showMedicineGenericName: stockForm.showMedicineGenericName,
      showMedicineManufacturer: stockForm.showMedicineManufacturer,
      showLastStockUpdate: stockForm.showLastStockUpdate,
      showStockPublicationInfo: stockForm.showStockPublicationInfo,
      // Never persist hospital pricing flags for ordinary retail pharmacies.
      showPtr: isHospitalPharmacy ? stockForm.showPtr : false,
      showPtc: isHospitalPharmacy ? stockForm.showPtc : false,
      showMrp: isHospitalPharmacy ? stockForm.showMrp : false,
    };

    try {
      if (session?.provider === 'supabase') {
        const res = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/website`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              section: 'stock_display',
              ...stockPayload,
            }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          stockDisplay?: Partial<WebsiteSettings>;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Unable to save stock display settings.');
        }
        const saved = pickStockDisplay(body.stockDisplay ?? stockPayload);
        setStockForm(saved);
        setSavedStockDisplay(saved);
        await refreshWorkspace();
        toast.success(
          'Stock display settings saved',
          'Pharmacy information settings were left untouched.',
        );
      } else {
        const updated = await repositories.pharmacies.updateWebsite(
          activePharmacyId,
          stockPayload,
          {
            actorRoleId: canEditSlug ? 'super_admin' : 'pharmacy_owner',
            expectedPharmacyId: canEditSlug ? undefined : activePharmacyId,
          },
        );
        const diff = diffObjects(
          savedStockDisplay as unknown as Record<string, unknown>,
          stockPayload as unknown as Record<string, unknown>,
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'website.stock_display_updated',
          module: 'website',
          entityType: 'pharmacy',
          entityId: activePharmacyId,
          summary: `Updated public medicine stock display settings (${stockPayload.showMedicineStock ? 'visible' : 'hidden'}).`,
          previousValue: diff?.previousValue ?? null,
          newValue: diff?.newValue ?? null,
        });
        const saved = pickStockDisplay(updated.website);
        setStockForm(saved);
        setSavedStockDisplay(saved);
        await refreshWorkspace();
        toast.success(
          'Stock display settings saved',
          'Pharmacy information settings were left untouched.',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save stock display settings.';
      toast.error('Stock display save failed', msg);
    } finally {
      setSavingStock(false);
    }
  };

  // Pharmacy-level weekly stock publication action (`publish` or `unpublish`).
  const handleStockPublication = async (action: 'publish' | 'unpublish') => {
    if (!canManage || !activePharmacyId) return;
    setPublishingStock(action);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/publish-stock`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          stockPublication?: StockPublicationInfo;
        };
        if (!res.ok || !body.stockPublication) {
          throw new Error(body.error || 'Unable to update stock publication status.');
        }
        setServerPublication(body.stockPublication);
        await refreshWorkspace();
      } else {
        const now = new Date().toISOString();
        setServerPublication((prev) => ({
          status: action === 'publish' ? 'published' : 'unpublished',
          frequency: prev?.frequency ?? 'weekly',
          lastPublishedAt: action === 'publish' ? now : prev?.lastPublishedAt ?? null,
          nextDueAt: null,
          publishSourceNote:
            action === 'publish'
              ? 'Published in local demo mode.'
              : 'Unpublished in local demo mode.',
        }));
      }

      toast.success(
        action === 'publish' ? 'Stock published' : 'Stock unpublished',
        action === 'publish'
          ? `${activePharmacy.name}’s published medicines are now marked live.`
          : `${activePharmacy.name}’s stock disclosure is now hidden. Existing records are retained.`,
      );
    } catch (err) {
      toast.error(
        action === 'publish' ? 'Publish failed' : 'Unpublish failed',
        err instanceof Error ? err.message : 'Unable to update stock publication status.',
      );
    } finally {
      setPublishingStock(null);
    }
  };

  const handleConfirmClassificationSave = async () => {
    if (!isRealSuperAdmin || !activePharmacyId || !activePharmacy) return;
    if (classificationChoice !== 'retail' && classificationChoice !== 'hospital') return;

    setSavingClassification(true);
    setHospitalPricingWarning(null);
    try {
      if (session?.provider === 'supabase') {
        const res = await fetch(
          `/api/admin/pharmacies/${encodeURIComponent(activePharmacyId)}/website`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              section: 'classification',
              pharmacyType: classificationChoice,
            }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          pharmacyType?: PharmacyType;
          missingHospitalFieldsCount?: number;
          totalMedicines?: number;
        };
        if (!res.ok || !body.pharmacyType) {
          throw new Error(body.error || 'Unable to update pharmacy classification.');
        }
        const savedType: PharmacyType =
          body.pharmacyType === 'hospital' ? 'hospital' : 'retail';
        setServerPharmacyType(savedType);
        setClassificationChoice(savedType);
        setServerHospitalFlag(savedType === 'hospital');
        await refreshWorkspace();
        setConfirmClassificationOpen(false);

        if (
          savedType === 'hospital' &&
          (body.missingHospitalFieldsCount ?? 0) > 0
        ) {
          const warning = `${body.missingHospitalFieldsCount} of ${body.totalMedicines ?? 0} existing medicine record(s) are missing required hospital details (manufacturer, brand, generic name, PTR, or PTC). Complete them in Medicine Management before publishing.`;
          setHospitalPricingWarning(warning);
          toast.warning('Switched to Hospital Pharmacy', warning);
        } else {
          toast.success(
            'Pharmacy classification updated',
            `${activePharmacy.name} is now set to ${
              savedType === 'hospital' ? 'Hospital Pharmacy' : 'Retail Pharmacy'
            }.`,
          );
        }
      } else {
        await repositories.pharmacies.updateProfile(
          activePharmacyId,
          { pharmacyType: classificationChoice },
          { actorRoleId: 'super_admin' },
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'pharmacy.classification_updated',
          module: 'website',
          entityType: 'pharmacy',
          entityId: activePharmacyId,
          summary: `Changed pharmacy classification for "${activePharmacy.name}" from ${currentSavedPharmacyType} to ${classificationChoice}.`,
          previousValue: { pharmacyType: currentSavedPharmacyType },
          newValue: { pharmacyType: classificationChoice },
        });
        setServerPharmacyType(classificationChoice);
        setServerHospitalFlag(classificationChoice === 'hospital');
        await refreshWorkspace();
        setConfirmClassificationOpen(false);
        toast.success(
          'Pharmacy classification updated',
          `${activePharmacy.name} is now set to ${
            classificationChoice === 'hospital' ? 'Hospital Pharmacy' : 'Retail Pharmacy'
          }.`,
        );
      }
    } catch (err) {
      toast.error(
        'Classification update failed',
        err instanceof Error ? err.message : 'Unable to update pharmacy classification.',
      );
    } finally {
      setSavingClassification(false);
    }
  };

  return (
    <>
      <Title
        eyebrow="Public Website"
        title="Website management"
        desc={`Control visibility, pharmacy disclosures, stock display, and contact details for ${activePharmacy.name}’s public page.`}
        action={
          <>
            <Badge dot tone={isHospitalPharmacy ? 'blue' : 'teal'}>
              {isHospitalPharmacy ? 'Hospital Pharmacy' : 'Retail Pharmacy'}
            </Badge>
            <Badge dot tone={pharmacyForm.isPublished ? 'green' : 'amber'}>
              {pharmacyForm.isPublished ? 'Published' : 'Unpublished'}
            </Badge>
            <Link href="/admin/qr">
              <Btn secondary>
                <QrCode size={16} /> View QR code
              </Btn>
            </Link>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          {/* INDEPENDENT CARD: Pharmacy Classification (Super Admin -> public.pharmacies.pharmacy_type) */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#123b33]">Pharmacy Classification</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Single source of truth stored on <code>public.pharmacies.pharmacy_type</code>.
                  Determines applicable public disclosure requirements and medicine entry fields.
                </p>
              </div>
              <Badge dot tone={currentSavedPharmacyType === 'hospital' ? 'blue' : 'teal'}>
                Current:{' '}
                {currentSavedPharmacyType === 'hospital'
                  ? 'Hospital Pharmacy'
                  : 'Retail Pharmacy'}
              </Badge>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3.5 text-xs transition-colors ${
                  classificationChoice === 'retail'
                    ? 'border-brand-500 bg-brand-50/70 text-[#123b33]'
                    : 'border-[#e4ece8] bg-white text-slate-600 hover:bg-[#f8fbf9]'
                } ${!isRealSuperAdmin ? 'cursor-not-allowed opacity-70' : ''}`}
              >
                <input
                  type="radio"
                  name="pharmacy_classification"
                  value="retail"
                  checked={classificationChoice === 'retail'}
                  disabled={!isRealSuperAdmin || savingClassification}
                  onChange={() => setClassificationChoice('retail')}
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                />
                <div>
                  <b className="block text-[#123b33]">Retail Pharmacy</b>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    Standard pharmacy info, licence, pharmacist, and weekly stock availability.
                  </span>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3.5 text-xs transition-colors ${
                  classificationChoice === 'hospital'
                    ? 'border-brand-500 bg-brand-50/70 text-[#123b33]'
                    : 'border-[#e4ece8] bg-white text-slate-600 hover:bg-[#f8fbf9]'
                } ${!isRealSuperAdmin ? 'cursor-not-allowed opacity-70' : ''}`}
              >
                <input
                  type="radio"
                  name="pharmacy_classification"
                  value="hospital"
                  checked={classificationChoice === 'hospital'}
                  disabled={!isRealSuperAdmin || savingClassification}
                  onChange={() => setClassificationChoice('hospital')}
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                />
                <div>
                  <b className="block text-[#123b33]">Hospital Pharmacy</b>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    Includes hospital medicine disclosures (manufacturer, brand, generic, PTR, PTC).
                  </span>
                </div>
              </label>
            </div>

            {hospitalPricingWarning && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                <b>Incomplete hospital medicine details:</b> {hospitalPricingWarning}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eef3f1] pt-3">
              <span className="text-[11px] text-slate-400">
                Does not alter UUID, slug, owner assignment, medicines, or existing website settings.
              </span>
              {isRealSuperAdmin && (
                <Btn
                  size="sm"
                  disabled={!isClassificationDirty || savingClassification}
                  onClick={() => setConfirmClassificationOpen(true)}
                >
                  Save Pharmacy Type
                </Btn>
              )}
            </div>
          </Card>

          <Card className="space-y-6">
          {/* INDEPENDENT FORM 1: Pharmacy Information (Visibility + Disclosures + Contact) */}
          <form onSubmit={handleSavePharmacyInfo} className="space-y-6">
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#123b33]">Website Visibility</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Manage public URL slug, search indexing visibility, and publishing status.
                  </p>
                </div>
                {isPharmacyDirty && <Badge tone="amber">Unsaved changes</Badge>}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Public URL slug"
                  error={liveSlugError}
                  hint={
                    canEditSlug
                      ? `Preview: ${publicUrl}`
                      : `Assigned by Super Admin (read-only): ${publicUrl}`
                  }
                >
                  <Input
                    disabled={!canManage || !canEditSlug}
                    value={pharmacyForm.publicUrlSlug}
                    onChange={(e) => {
                      setSlugError(null);
                      setPharmacyForm((f) => ({
                        ...f,
                        publicUrlSlug: sanitizeSlugTyping(e.target.value),
                      }));
                    }}
                    onBlur={() => {
                      if (!canEditSlug) return;
                      const trimmed = slugify(pharmacyForm.publicUrlSlug);
                      if (trimmed !== pharmacyForm.publicUrlSlug) {
                        setPharmacyForm((f) => ({ ...f, publicUrlSlug: trimmed }));
                      }
                    }}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </Field>
                <Field
                  label="Visibility mode"
                  hint={
                    pharmacyForm.visibility === 'public'
                      ? 'Accessible and eligible for search indexing.'
                      : pharmacyForm.visibility === 'unlisted'
                        ? 'Accessible via direct URL / QR; excluded from search indexing.'
                        : 'Visible to authorized admins only.'
                  }
                >
                  <Select
                    disabled={!canManage}
                    value={pharmacyForm.visibility}
                    onChange={(e) =>
                      setPharmacyForm((f) => ({
                        ...f,
                        visibility: e.target.value as WebsiteSettings['visibility'],
                      }))
                    }
                  >
                    <option value="public">Public (listed & searchable)</option>
                    <option value="unlisted">Unlisted (QR / direct link only)</option>
                    <option value="private">Private (admin preview only)</option>
                  </Select>
                </Field>
                <Field label="QR standee headline" className="sm:col-span-2">
                  <Input
                    disabled={!canManage}
                    value={pharmacyForm.qrHeadline}
                    onChange={(e) =>
                      setPharmacyForm((f) => ({ ...f, qrHeadline: e.target.value }))
                    }
                    placeholder="Scan to check medicine availability"
                  />
                </Field>
              </div>

              <Switch
                disabled={!canManage}
                checked={pharmacyForm.isPublished}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, isPublished: next }))}
                label="Publish public pharmacy profile"
                description="When disabled, visitors see a temporary maintenance / unavailable notice instead of the pharmacy page."
              />
            </section>

            <section className="space-y-3 border-t border-[#eaf1ed] pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[#123b33]">
                    <ShieldCheck size={16} className="text-brand-600" />
                    Pharmacy Information Display
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Licence holder and appointed pharmacist are separate roles and displayed independently.
                  </p>
                </div>
                <Badge dot tone={verification.tone}>
                  {verification.label}
                </Badge>
              </div>

              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showLicenseInfo}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showLicenseInfo: next }))}
                label="Show drug licence information"
                description={
                  activePharmacy.license.licenseNumber
                    ? `Licence no.: ${activePharmacy.license.licenseNumber} (${activePharmacy.license.licenseType}).`
                    : 'No drug licence number has been entered yet.'
                }
              />
              <Switch
                disabled={!canManage || !pharmacyForm.showLicenseInfo}
                checked={pharmacyForm.showLicenseBadge}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showLicenseBadge: next }))}
                label="Show licence verification badge"
                description={
                  verification.isVerified
                    ? 'Licence verification has been confirmed. Badge can be displayed publicly.'
                    : 'Not yet verified — badge will never show as Verified solely because a licence number exists.'
                }
              />
              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showLicenseHolder}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showLicenseHolder: next }))}
                label="Show licence holder name"
                description={
                  activePharmacy.licenseHolderName?.trim()
                    ? `Licence holder: ${activePharmacy.licenseHolderName} (separate from appointed pharmacist).`
                    : 'Displayed when a licence holder name is recorded in pharmacy details.'
                }
              />
              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showLicenseAddress}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showLicenseAddress: next }))}
                label="Show licensed premises address"
                description={
                  activePharmacy.license.licensedPremises?.trim() ||
                  `${activePharmacy.address}, ${activePharmacy.city}`
                }
              />
              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showPharmacistInfo}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showPharmacistInfo: next }))}
                label="Show appointed pharmacist details"
                description={
                  primaryPharmacist
                    ? `Displays full name (${primaryPharmacist.fullName}), registration no. (${primaryPharmacist.registrationNumber}), photograph, and optional qualification (${primaryPharmacist.qualification}).`
                    : 'Displays full name, registration number, photograph, and optional qualification once an active pharmacist is appointed.'
                }
              />
            </section>

            <section className="space-y-3 border-t border-[#eaf1ed] pt-5">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#123b33]">
                  <Phone size={16} className="text-brand-600" />
                  Public Contact Information
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Uses existing pharmacy profile details without duplicating contact fields.
                </p>
              </div>

              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showPublicContact}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showPublicContact: next }))}
                label="Show public contact number"
                description={activePharmacy.phone || 'No phone number added in Pharmacy Profile.'}
              />
              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showOpeningHours}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showOpeningHours: next }))}
                label="Show opening hours"
                description={
                  activePharmacy.openingHours || 'No opening hours added in Pharmacy Profile.'
                }
              />
              <Switch
                disabled={!canManage}
                checked={pharmacyForm.showMapLink}
                onChange={(next) => setPharmacyForm((f) => ({ ...f, showMapLink: next }))}
                label="Show Google Maps link"
                description={
                  mapsLinkAvailable
                    ? 'Uses existing map link or coordinates from Pharmacy Profile.'
                    : 'Add Google Maps URL or coordinates in Pharmacy Profile to enable directions.'
                }
              />
            </section>

            {canManage && (
              <div className="flex justify-end">
                <Btn type="submit" loading={savingPharmacy} disabled={isSlugTaken}>
                  Save pharmacy information
                </Btn>
              </div>
            )}
          </form>

          {/* INDEPENDENT FORM 2: Medicine Stock Display + Conditional Hospital Price Disclosure */}
          <form
            onSubmit={handleSaveStockDisplay}
            className="space-y-5 border-t-2 border-[#e4ece8] pt-6"
          >
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[#123b33]">
                    <Package size={16} className="text-brand-600" />
                    Medicine Stock Display
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Controls which existing Medicine Management fields appear publicly. Saved independently from pharmacy information.
                  </p>
                </div>
                {isStockDirty && <Badge tone="amber">Unsaved changes</Badge>}
              </div>

              <Switch
                disabled={!canManage}
                checked={stockForm.showMedicineStock}
                onChange={(next) => setStockForm((f) => ({ ...f, showMedicineStock: next }))}
                label="Show medicine availability publicly"
                description="Display public medicines with name, strength, dosage form, pack size, and availability status."
              />
              <Switch
                disabled={!canManage || !stockForm.showMedicineStock}
                checked={stockForm.showQuantities}
                onChange={(next) => setStockForm((f) => ({ ...f, showQuantities: next }))}
                label="Display exact stock quantities"
                description="When off, visitors see only In stock / Low stock / Out of stock badges."
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Switch
                  disabled={!canManage || !stockForm.showMedicineStock}
                  checked={stockForm.showMedicineBrandName}
                  onChange={(next) =>
                    setStockForm((f) => ({ ...f, showMedicineBrandName: next }))
                  }
                  label="Show medicine brand name"
                />
                <Switch
                  disabled={!canManage || !stockForm.showMedicineStock}
                  checked={stockForm.showMedicineGenericName}
                  onChange={(next) =>
                    setStockForm((f) => ({ ...f, showMedicineGenericName: next }))
                  }
                  label="Show generic name"
                />
                <Switch
                  disabled={!canManage || !stockForm.showMedicineStock}
                  checked={stockForm.showMedicineManufacturer}
                  onChange={(next) =>
                    setStockForm((f) => ({ ...f, showMedicineManufacturer: next }))
                  }
                  label="Show manufacturer"
                />
                <Switch
                  disabled={!canManage || !stockForm.showMedicineStock}
                  checked={stockForm.showLastStockUpdate}
                  onChange={(next) =>
                    setStockForm((f) => ({ ...f, showLastStockUpdate: next }))
                  }
                  label="Show last stock update date"
                />
              </div>
              <Switch
                disabled={!canManage || !stockForm.showMedicineStock}
                checked={stockForm.showStockPublicationInfo}
                onChange={(next) =>
                  setStockForm((f) => ({ ...f, showStockPublicationInfo: next }))
                }
                label="Show stock publication information"
                description="Displays publication status and last-updated timestamp from the weekly stock publication schedule."
              />
              <p className="rounded-xl bg-[#f7faf8] px-3.5 py-2.5 text-[11px] leading-5 text-slate-500">
                Private medicine batch numbers and expiry details are not exposed publicly by
                default. Medicine entries are managed exclusively under{' '}
                <Link
                  href="/admin/inventory"
                  className="font-semibold text-brand-700 hover:underline"
                >
                  Medicine Management
                </Link>
                .
              </p>
            </section>

            {isHospitalPharmacy && (
              <section className="space-y-3 border-t border-[#eaf1ed] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#123b33]">
                      Hospital Medicine Price Disclosure
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Available because this store is classified as a hospital pharmacy or requires hospital price disclosure.
                    </p>
                  </div>
                  <Badge tone="blue">Hospital Only</Badge>
                </div>

                <Switch
                  disabled={!canManage}
                  checked={stockForm.showPtr}
                  onChange={(next) => setStockForm((f) => ({ ...f, showPtr: next }))}
                  label="Display PTR (Price to Retailer)"
                  description="Uses existing medicines.ptr values. Missing prices are omitted rather than shown as zero."
                />
                <Switch
                  disabled={!canManage}
                  checked={stockForm.showPtc}
                  onChange={(next) => setStockForm((f) => ({ ...f, showPtc: next }))}
                  label="Display PTC (Price to Consumer)"
                  description="Uses existing medicines.ptc values. Missing prices are omitted rather than shown as zero."
                />
                <Switch
                  disabled={!canManage}
                  checked={stockForm.showMrp}
                  onChange={(next) => setStockForm((f) => ({ ...f, showMrp: next }))}
                  label="Display MRP (optional)"
                  description="Uses existing medicines.mrp values where available."
                />
              </section>
            )}

            {canManage && (
              <div className="flex justify-end">
                <Btn type="submit" loading={savingStock}>
                  Save stock display settings
                </Btn>
              </div>
            )}
          </form>

          <p className="rounded-xl border border-[#e4ece8] bg-[#f8fbf9] px-3.5 py-2.5 text-[11px] leading-5 text-slate-500">
            Applicable UPFSDA directions govern mandatory pharmacy disclosures; optional toggles
            must not hide required information. PharmaComply is a management platform and is not
            government-approved.
          </p>
        </Card>
        </div>

        {/* Right Column */}
        <div className="space-y-5">
          <Card>
            <div className="mb-3 flex items-center gap-2">
              <Globe size={17} className="text-brand-600" />
              <h2 className="font-bold text-[#123b33]">Public profile URL</h2>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#dce6e1] bg-[#f7faf8] px-3 py-2.5 text-xs">
              <span className="min-w-0 flex-1 truncate font-medium text-[#123b33]">
                {publicUrl}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg p-1.5 text-brand-700 hover:bg-brand-100/70"
                aria-label="Copy public URL"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
            <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-400">
              <ExternalLink size={12} />
              {pharmacyForm.isPublished
                ? pharmacyForm.visibility === 'public'
                  ? 'Indexed and accessible at this public URL.'
                  : pharmacyForm.visibility === 'unlisted'
                    ? 'Direct link / QR accessible (no search indexing).'
                    : 'Private preview only.'
                : 'Unpublished — visitors see a temporary unavailable notice.'}
            </p>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#123b33]">
                <CalendarClock size={16} className="text-brand-600" />
                Stock Publication Information
              </h3>
              <Badge dot tone={pubBadge.tone}>
                {pubBadge.label}
              </Badge>
            </div>
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Current status</span>
                <b className="text-[#123b33]">{pubBadge.label}</b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Last published</span>
                <b className="text-[#123b33]">
                  {stockPublication.lastPublishedAt
                    ? formatDateTime(stockPublication.lastPublishedAt)
                    : 'Never'}
                </b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Next update due</span>
                <b className="text-[#123b33]">
                  {nextDueDate ? formatDateTime(nextDueDate) : 'Pending first publish'}
                </b>
              </li>
              <li className="flex justify-between gap-2">
                <span>Update frequency</span>
                <b className="capitalize text-[#123b33]">{stockPublication.frequency}</b>
              </li>
            </ul>
            <p className="mt-3 text-[11px] leading-4 text-slate-400">
              Reflects the weekly stock publication record. Stock is never marked published merely
              because medicine records exist.
            </p>
            {stockPublication.publishSourceNote && (
              <p className="mt-1.5 text-[11px] leading-4 text-slate-500">
                Note: {stockPublication.publishSourceNote}
              </p>
            )}
            {canManage && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Btn
                  size="sm"
                  loading={publishingStock === 'publish'}
                  disabled={publishingStock !== null}
                  onClick={() => void handleStockPublication('publish')}
                >
                  {stockPublication.status === 'published' ? 'Republish stock' : 'Publish stock'}
                </Btn>
                {stockPublication.status === 'published' && (
                  <Btn
                    size="sm"
                    secondary
                    loading={publishingStock === 'unpublish'}
                    disabled={publishingStock !== null}
                    onClick={() => void handleStockPublication('unpublish')}
                  >
                    Unpublish stock
                  </Btn>
                )}
              </div>
            )}
          </Card>

          <Card>
            <h3 className="text-sm font-bold text-[#123b33]">Public display summary</h3>
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Page status</span>
                <b className="text-[#123b33]">
                  {pharmacyForm.isPublished ? 'Live' : 'Maintenance / Draft'}
                </b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Visibility</span>
                <b className="capitalize text-[#123b33]">{pharmacyForm.visibility}</b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Stock display mode</span>
                <b className="text-right text-[#123b33]">
                  {stockForm.showMedicineStock
                    ? stockForm.showQuantities
                      ? 'Status + quantities'
                      : 'Status badges only'
                    : 'Hidden'}
                </b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Medicine details</span>
                <b className="text-right text-[#123b33]">
                  {!stockForm.showMedicineStock
                    ? 'Hidden'
                    : enabledMedicineFields.length > 0
                      ? enabledMedicineFields.join(', ')
                      : 'Base fields only'}
                </b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Licence info</span>
                <b className="text-right text-[#123b33]">
                  {pharmacyForm.showLicenseInfo
                    ? pharmacyForm.showLicenseBadge && verification.isVerified
                      ? 'Shown (verified badge)'
                      : pharmacyForm.showLicenseBadge
                        ? 'Shown (unverified)'
                        : 'Shown'
                    : 'Hidden'}
                </b>
              </li>
              <li className="flex justify-between gap-2 border-b border-[#eef3f1] pb-2">
                <span>Pharmacist info</span>
                <b className="flex items-center gap-1 text-right text-[#123b33]">
                  {pharmacyForm.showPharmacistInfo ? (
                    <>
                      <UserCheck size={12} className="text-brand-600" />
                      {primaryPharmacist ? primaryPharmacist.fullName : 'Shown'}
                    </>
                  ) : (
                    'Hidden'
                  )}
                </b>
              </li>
              <li
                className={`flex justify-between gap-2 ${
                  isHospitalPharmacy ? 'border-b border-[#eef3f1] pb-2' : ''
                }`}
              >
                <span>Public contact</span>
                <b className="flex items-center gap-1 text-right text-[#123b33]">
                  {enabledContactFields.length > 0 ? (
                    <>
                      {pharmacyForm.showMapLink && <MapPin size={12} className="text-brand-600" />}
                      {enabledContactFields.join(', ')}
                    </>
                  ) : (
                    'Hidden'
                  )}
                </b>
              </li>
              {isHospitalPharmacy && (
                <li className="flex justify-between gap-2">
                  <span>Hospital prices</span>
                  <b className="text-right text-[#123b33]">
                    {enabledPriceFields.length > 0
                      ? enabledPriceFields.join(', ')
                      : 'Hidden'}
                  </b>
                </li>
              )}
            </ul>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClassificationOpen}
        onClose={() => {
          if (!savingClassification) setConfirmClassificationOpen(false);
        }}
        onConfirm={handleConfirmClassificationSave}
        loading={savingClassification}
        title="Change pharmacy classification"
        confirmLabel="Confirm & Save Pharmacy Type"
        message={`Change "${activePharmacy.name}" from ${
          currentSavedPharmacyType === 'hospital' ? 'Hospital Pharmacy' : 'Retail Pharmacy'
        } to ${
          classificationChoice === 'hospital' ? 'Hospital Pharmacy' : 'Retail Pharmacy'
        }? Changing the pharmacy type changes the applicable public website disclosure requirements (${
          classificationChoice === 'hospital'
            ? 'manufacturer, brand, generic name, PTR, and PTC disclosures where applicable'
            : 'standard pharmacy info, licence, pharmacist, and weekly stock availability'
        }). The pharmacy UUID, slug, owner assignment, existing medicine records, and saved website settings will not be deleted or altered. Incomplete hospital pricing data will never be auto-published.`}
      />
    </>
  );
}

export default function WebsiteSettingsPage() {
  return (
    <PermissionGuard required={['website.view']}>
      <WebsiteSettingsContent />
    </PermissionGuard>
  );
}
