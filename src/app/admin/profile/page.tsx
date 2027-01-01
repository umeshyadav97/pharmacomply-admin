'use client';

import Link from 'next/link';
import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  MapPin,
  Phone,
  Store,
  Trash2,
  Upload,
} from 'lucide-react';
import { AnimatedNumber } from '@/components/animated-number';
import { useWorkspace } from '@/components/auth-provider';
import { ConfirmedLocation, LocationPickerModal } from '@/components/location-picker-modal';
import { PermissionGuard } from '@/components/permission-guard';
import { useToast } from '@/components/toast-provider';
import {
  Badge,
  Btn,
  Card,
  Field,
  Input,
  LoadingState,
  Textarea,
  Title,
} from '@/components/ui';
import { repositories } from '@/lib/repositories';
import {
  deletePharmacyImage,
  uploadCanonicalPharmacyImage,
  uploadPharmacyImage,
  validatePharmacyImageFile,
} from '@/lib/supabase/storage';
import { DocumentAttachment } from '@/lib/types';
import {
  computeProfileCompleteness,
  diffObjects,
  extractCoordinatesFromMapUrl,
  formatFileSize,
  readFileAsDataUrl,
  slugify,
} from '@/lib/utils';
import { validatePharmacyProfile } from '@/lib/validation/schemas';

function ProfileContent() {
  const toast = useToast();
  const {
    session,
    activePharmacy,
    activePharmacyId,
    can,
    isRealSuperAdmin,
    effectiveRole,
    refreshWorkspace,
    logAction,
  } = useWorkspace();
  const canUpdate = can('profile.update');
  const canEditSlug = isRealSuperAdmin && effectiveRole?.id === 'super_admin';

  const [form, setForm] = useState({
    name: '',
    slug: '',
    address: '',
    city: '',
    district: '',
    state: '',
    pinCode: '',
    latitude: '',
    longitude: '',
    googleMapsUrl: '',
    phone: '',
    email: '',
    openingHours: '',
    about: '',
  });
  const [selectedMapAddress, setSelectedMapAddress] = useState<string | null>(null);
  const [mapLinkNotice, setMapLinkNotice] = useState<string | null>(null);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);

  const [profileImage, setProfileImage] = useState<DocumentAttachment | null>(null);
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);
  const [pendingLogoPreviewUrl, setPendingLogoPreviewUrl] = useState<string | null>(null);
  const [removeLogoPending, setRemoveLogoPending] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoBroken, setLogoBroken] = useState(false);
  const [storePhotoFile, setStorePhotoFile] = useState<File | null>(null);
  const [storePhotoPreviewUrl, setStorePhotoPreviewUrl] = useState<string | null>(null);
  const [storePhotoDemoDataUrl, setStorePhotoDemoDataUrl] = useState<string | null>(null);
  const [removeStorePhotoPending, setRemoveStorePhotoPending] = useState(false);
  const [storePhotoError, setStorePhotoError] = useState<string | null>(null);
  const [storePhotoBroken, setStorePhotoBroken] = useState(false);
  const [storePhotoCacheV, setStorePhotoCacheV] = useState(0);
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const isSupabaseProvider = session?.provider === 'supabase';

  useEffect(() => {
    return () => {
      if (pendingLogoPreviewUrl) {
        URL.revokeObjectURL(pendingLogoPreviewUrl);
      }
    };
  }, [pendingLogoPreviewUrl]);

  useEffect(() => {
    return () => {
      if (storePhotoPreviewUrl) {
        URL.revokeObjectURL(storePhotoPreviewUrl);
      }
    };
  }, [storePhotoPreviewUrl]);

  useEffect(() => {
    if (!activePharmacy) return;
    setForm({
      name: activePharmacy.name,
      slug: activePharmacy.slug,
      address: activePharmacy.address,
      city: activePharmacy.city,
      district: activePharmacy.district ?? '',
      state: activePharmacy.state,
      pinCode: activePharmacy.pinCode ?? '',
      latitude: activePharmacy.latitude ?? '',
      longitude: activePharmacy.longitude ?? '',
      googleMapsUrl: activePharmacy.googleMapsUrl ?? '',
      phone: activePharmacy.phone,
      email: activePharmacy.email,
      openingHours: activePharmacy.openingHours,
      about: activePharmacy.about,
    });
    setProfileImage(activePharmacy.profileImage ?? null);
    setPendingLogoFile(null);
    setPendingLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveLogoPending(false);
    setLogoError(null);
    setLogoBroken(false);
    setStorePhotoFile(null);
    setStorePhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setStorePhotoDemoDataUrl(
      session?.provider === 'supabase' ? null : (activePharmacy.storePhotoUrl ?? null),
    );
    setRemoveStorePhotoPending(false);
    setStorePhotoError(null);
    setStorePhotoBroken(false);
    setSelectedMapAddress(null);
    setMapLinkNotice(null);
    setErrors({});
  }, [activePharmacy, session?.provider]);

  if (!activePharmacy || !activePharmacyId) {
    return <LoadingState label="Loading pharmacy profile..." />;
  }

  // Logo & map location are strictly OPTIONAL and never reduce completeness.
  const completeness = computeProfileCompleteness({
    ...activePharmacy,
    ...form,
    profileImage,
  });

  const hasCoords = Boolean(
    form.latitude.trim() &&
      form.longitude.trim() &&
      !Number.isNaN(Number(form.latitude)) &&
      !Number.isNaN(Number(form.longitude)),
  );
  const previewMapsUrl =
    form.googleMapsUrl.trim() ||
    (hasCoords
      ? `https://www.google.com/maps?q=${encodeURIComponent(
          `${form.latitude.trim()},${form.longitude.trim()}`,
        )}`
      : null);

  const handleMapUrlChange = (value: string) => {
    setForm((f) => ({ ...f, googleMapsUrl: value }));
    if (!value.trim()) {
      setMapLinkNotice(null);
      return;
    }
    const extracted = extractCoordinatesFromMapUrl(value);
    if (extracted) {
      setForm((f) => ({
        ...f,
        googleMapsUrl: value,
        latitude: extracted.lat,
        longitude: extracted.lng,
      }));
      setSelectedMapAddress(null);
      setMapLinkNotice(null);
      toast.success('Coordinates extracted', 'Map pin updated from Google Maps link.');
    } else {
      setMapLinkNotice(
        'Coordinates could not be extracted from this link. Please click "Select Location on Map" to pin your exact shop location.',
      );
    }
  };

  const handleLocationConfirmed = (location: ConfirmedLocation) => {
    setForm((f) => ({
      ...f,
      latitude: location.lat,
      longitude: location.lng,
    }));
    setSelectedMapAddress(location.address);
    setMapLinkNotice(null);
    toast.info('Location pinned', 'Click "Save changes" to persist this location.');
  };

  const handleClearLocation = () => {
    setForm((f) => ({ ...f, latitude: '', longitude: '', googleMapsUrl: '' }));
    setSelectedMapAddress(null);
    setMapLinkNotice(null);
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!canUpdate) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLogoError(null);

    if (isSupabaseProvider) {
      const validationError = validatePharmacyImageFile(file);
      if (validationError) {
        setLogoError(validationError);
        toast.error('Invalid image', validationError);
        return;
      }
      const previewUrl = URL.createObjectURL(file);
      setPendingLogoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return previewUrl;
      });
      setPendingLogoFile(file);
      setRemoveLogoPending(false);
      setLogoBroken(false);
      toast.info('Logo preview ready', 'Click "Save changes" to upload and save this logo.');
      return;
    }

    // Local Demo Mode fallback
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      const msg = 'Please select a PNG, JPG, or WebP logo/image.';
      setLogoError(msg);
      toast.error('Invalid file type', msg);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file, 900 * 1024);
      setProfileImage({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataUrl,
        uploadedAt: new Date().toISOString(),
      });
      setLogoBroken(false);
      toast.info('Logo staged', 'Click "Save changes" to persist this image.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read image.';
      setLogoError(msg);
      toast.error('Upload failed', msg);
    }
  };

  const handleCancelLogoSelection = () => {
    setPendingLogoFile(null);
    setPendingLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveLogoPending(false);
    setLogoError(null);
    setLogoBroken(false);
  };

  const handleRemoveLogo = () => {
    if (isSupabaseProvider) {
      if (pendingLogoFile) {
        handleCancelLogoSelection();
        return;
      }
      setRemoveLogoPending(true);
      setLogoError(null);
      toast.info('Logo marked for removal', 'Click "Save changes" to remove the saved logo.');
      return;
    }
    setProfileImage(null);
  };

  const handleStorePhotoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!canUpdate) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setStorePhotoError(null);
    const validationError = validatePharmacyImageFile(file);
    if (validationError) {
      setStorePhotoError(validationError);
      toast.error('Invalid image', validationError);
      return;
    }

    if (isSupabaseProvider) {
      const previewUrl = URL.createObjectURL(file);
      setStorePhotoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return previewUrl;
      });
      setStorePhotoFile(file);
      setRemoveStorePhotoPending(false);
      setStorePhotoBroken(false);
      toast.info('Store photo preview ready', 'Click "Save changes" to upload and save.');
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file, 3 * 1024 * 1024);
      setStorePhotoDemoDataUrl(dataUrl);
      setStorePhotoBroken(false);
      toast.info('Store photo staged', 'Click "Save changes" to persist this image.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read image.';
      setStorePhotoError(msg);
      toast.error('Upload failed', msg);
    }
  };

  const handleCancelStorePhotoSelection = () => {
    setStorePhotoFile(null);
    setStorePhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveStorePhotoPending(false);
    setStorePhotoError(null);
    setStorePhotoBroken(false);
  };

  const handleRemoveStorePhoto = () => {
    if (isSupabaseProvider) {
      if (storePhotoFile) {
        handleCancelStorePhotoSelection();
        return;
      }
      setRemoveStorePhotoPending(true);
      setStorePhotoError(null);
      toast.info('Store photo marked for removal', 'Click "Save changes" to remove it.');
      return;
    }
    setStorePhotoDemoDataUrl(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!canUpdate) {
      toast.error('Permission denied', 'Your account cannot edit pharmacy profile details.');
      return;
    }

    const parsed = validatePharmacyProfile(form);
    if (!parsed.success) {
      setErrors(parsed.errors);
      return;
    }

    setErrors({});
    setLogoError(null);
    setStorePhotoError(null);
    setSaving(true);

    const previousLogoPath = activePharmacy.logoPath ?? null;
    const previousStorePhotoPath = activePharmacy.storePhotoPath ?? null;
    let newlyUploadedPath: string | null = null;
    let newlyUploadedStorePath: string | null = null;
    let currentStage: 'uploading' | 'saving' = 'saving';

    try {
      let nextLogoPath: string | null | undefined = undefined;
      let nextStorePhotoPath: string | null | undefined = undefined;
      if (isSupabaseProvider) {
        if (pendingLogoFile) {
          currentStage = 'uploading';
          setUploadStage('uploading');
          const uploaded = await uploadPharmacyImage(
            activePharmacyId,
            'logo',
            pendingLogoFile,
          );
          newlyUploadedPath = uploaded.path;
          nextLogoPath = uploaded.path;
        } else if (removeLogoPending) {
          nextLogoPath = null;
        }

        if (storePhotoFile) {
          currentStage = 'uploading';
          setUploadStage('uploading');
          const uploadedStore = await uploadCanonicalPharmacyImage(
            activePharmacyId,
            'store',
            storePhotoFile,
          );
          newlyUploadedStorePath = uploadedStore.path;
          nextStorePhotoPath = uploadedStore.path;
        } else if (removeStorePhotoPending) {
          nextStorePhotoPath = null;
        }
      }

      currentStage = 'saving';
      setUploadStage('saving');
      const updated = await repositories.pharmacies.updateProfile(
        activePharmacyId,
        {
          ...parsed.data,
          googleMapsUrl: form.googleMapsUrl.trim() || undefined,
          slug: canEditSlug ? parsed.data.slug : activePharmacy.slug,
          ...(isSupabaseProvider
            ? {
                ...(nextLogoPath !== undefined ? { logoPath: nextLogoPath } : {}),
                ...(nextStorePhotoPath !== undefined
                  ? { storePhotoPath: nextStorePhotoPath }
                  : {}),
              }
            : { profileImage, storePhotoUrl: storePhotoDemoDataUrl }),
        },
        {
          actorRoleId: canEditSlug ? 'super_admin' : 'pharmacy_owner',
          expectedPharmacyId: canEditSlug ? undefined : activePharmacyId,
        },
      );

      // Safe cleanup of replaced/removed Storage objects strictly AFTER DB update succeeds.
      if (
        isSupabaseProvider &&
        previousLogoPath &&
        nextLogoPath !== undefined &&
        previousLogoPath !== nextLogoPath
      ) {
        const cleanup = await deletePharmacyImage(previousLogoPath);
        if (!cleanup.ok && cleanup.error) {
          console.warn('[profile logo cleanup] old object not removed:', cleanup.error);
        }
      }
      if (
        isSupabaseProvider &&
        previousStorePhotoPath &&
        nextStorePhotoPath !== undefined &&
        previousStorePhotoPath !== nextStorePhotoPath
      ) {
        const cleanupStore = await deletePharmacyImage(previousStorePhotoPath);
        if (!cleanupStore.ok && cleanupStore.error) {
          console.warn('[store photo cleanup] old object not removed:', cleanupStore.error);
        }
      }

      if (isSupabaseProvider && nextStorePhotoPath !== undefined) {
        setStorePhotoCacheV(Date.now());
      }

      setPendingLogoFile(null);
      setPendingLogoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setRemoveLogoPending(false);
      handleCancelStorePhotoSelection();

      const diff = diffObjects(
        activePharmacy as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
      );
      await logAction({
        pharmacyId: activePharmacyId,
        action: 'profile.updated',
        module: 'profile',
        entityType: 'pharmacy',
        entityId: updated.id,
        summary: `Updated pharmacy profile for "${updated.name}".`,
        previousValue: diff?.previousValue ?? null,
        newValue: diff?.newValue ?? null,
      });
      await refreshWorkspace();

      if (isSupabaseProvider && parsed.data.district?.trim()) {
        toast.warning(
          'Supported profile fields saved',
          'District is not yet a column in public.pharmacies and was not saved.',
        );
      } else {
        toast.success('Profile saved', 'Pharmacy details and logo saved successfully.');
      }
    } catch (err) {
      // If DB update failed after uploading a new logo, clean up the orphan object.
      if (newlyUploadedPath) {
        await deletePharmacyImage(newlyUploadedPath);
      }
      if (newlyUploadedStorePath && newlyUploadedStorePath !== previousStorePhotoPath) {
        await deletePharmacyImage(newlyUploadedStorePath);
      }
      const message = err instanceof Error ? err.message : 'Unable to save profile.';
      if (currentStage === 'uploading') {
        if (storePhotoFile) setStorePhotoError(message);
        else setLogoError(message);
      } else if (message.toLowerCase().includes('store_photo_path')) {
        setStorePhotoError(message);
      }
      toast.error('Could not save profile', message);
    } finally {
      setUploadStage('idle');
      setSaving(false);
    }
  };

  const displayedLogoSrc = logoBroken
    ? null
    : isSupabaseProvider
      ? removeLogoPending
        ? null
        : pendingLogoPreviewUrl || activePharmacy.logoUrl || null
      : profileImage?.dataUrl || null;

  const hasSavedLogo = isSupabaseProvider
    ? Boolean(activePharmacy.logoPath && activePharmacy.logoUrl)
    : Boolean(profileImage);

  const hasPendingLogoChange = isSupabaseProvider
    ? Boolean(pendingLogoFile || removeLogoPending)
    : false;

  const savedStorePhotoUrl = isSupabaseProvider
    ? activePharmacy.storePhotoUrl
      ? storePhotoCacheV
        ? `${activePharmacy.storePhotoUrl}${activePharmacy.storePhotoUrl.includes('?') ? '&' : '?'}v=${storePhotoCacheV}`
        : activePharmacy.storePhotoUrl
      : null
    : storePhotoDemoDataUrl;

  const displayedStorePhotoSrc = storePhotoBroken
    ? null
    : isSupabaseProvider
      ? removeStorePhotoPending
        ? null
        : storePhotoPreviewUrl || savedStorePhotoUrl || null
      : storePhotoDemoDataUrl || null;

  const hasSavedStorePhoto = isSupabaseProvider
    ? Boolean(activePharmacy.storePhotoPath && activePharmacy.storePhotoUrl)
    : Boolean(storePhotoDemoDataUrl);

  const hasPendingStorePhotoChange = isSupabaseProvider
    ? Boolean(storePhotoFile || removeStorePhotoPending)
    : false;

  const fullFormattedAddress = [
    form.address,
    form.city,
    form.district,
    form.state,
    form.pinCode,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <>
      <div className="mb-3">
        <Link
          href="/admin/settings"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:underline"
        >
          <ArrowLeft size={14} /> Back to Settings
        </Link>
      </div>

      <Title
        eyebrow="Settings · Pharmacy Profile"
        title="Pharmacy profile"
        desc="Update your pharmacy details, pick your location on the map, optionally add a logo, and preview your public profile live."
        action={
          <Badge tone={completeness.percentage === 100 ? 'green' : 'teal'}>
            Profile {completeness.percentage}% complete
          </Badge>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1.25fr_1fr]">
        <Card>
          <form onSubmit={handleSave} className="space-y-5">
            {/* Locked identifiers */}
            <div className="grid gap-4 rounded-xl border border-[#e4ece8] bg-[#f7faf8] p-4 sm:grid-cols-2">
              <Field label="Assigned pharmacy ID" hint="Assigned by Super Admin (locked)">
                <div className="relative">
                  <Input disabled value={activePharmacy.id} className="pr-9 font-mono text-xs" />
                  <Lock size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                </div>
              </Field>
              <Field
                label="Public URL slug"
                error={errors.slug}
                hint={
                  canEditSlug
                    ? `Super Admin editable (/p/${form.slug || 'slug'})`
                    : 'Assigned by Super Admin (locked)'
                }
                required
              >
                <div className="relative">
                  <Input
                    disabled={!canUpdate || !canEditSlug}
                    value={form.slug}
                    onChange={(e) => setForm((f) => ({ ...f, slug: slugify(e.target.value) }))}
                    className="pr-9 font-mono text-xs"
                  />
                  {!canEditSlug && (
                    <Lock size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  )}
                </div>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Pharmacy name" error={errors.name} required className="sm:col-span-2">
                <Input
                  disabled={!canUpdate}
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </Field>
              <Field label="Phone number" error={errors.phone} required>
                <Input
                  disabled={!canUpdate}
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                />
              </Field>
              <Field label="Email address" error={errors.email} required>
                <Input
                  disabled={!canUpdate}
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                />
              </Field>
              <Field label="Street address" error={errors.address} required className="sm:col-span-2">
                <Input
                  disabled={!canUpdate}
                  value={form.address}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                />
              </Field>
              <Field label="City" error={errors.city} required>
                <Input
                  disabled={!canUpdate}
                  value={form.city}
                  onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                />
              </Field>
              <Field label="District">
                <Input
                  disabled={!canUpdate}
                  value={form.district}
                  onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
                  placeholder="e.g. Prayagraj"
                />
              </Field>
              <Field label="State" error={errors.state} required>
                <Input
                  disabled={!canUpdate}
                  value={form.state}
                  onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
                />
              </Field>
              <Field label="PIN code" error={errors.pinCode} hint="6-digit Indian PIN code">
                <Input
                  disabled={!canUpdate}
                  inputMode="numeric"
                  maxLength={6}
                  value={form.pinCode}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      pinCode: e.target.value.replace(/\D/g, '').slice(0, 6),
                    }))
                  }
                  placeholder="e.g. 211001"
                />
              </Field>
            </div>

            {/* Pharmacy Location (friendly map picker + optional Google Maps URL; no lat/lng inputs) */}
            <section className="space-y-3 rounded-2xl border border-[#e4ece8] bg-[#f8fbf9] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[#123b33]">
                    <MapPin size={16} className="text-brand-600" />
                    Pharmacy Location (Optional)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Pin your exact shop entrance on the map so patients can find directions easily.
                  </p>
                </div>
                {canUpdate && (
                  <div className="flex items-center gap-2">
                    <Btn size="sm" secondary onClick={() => setMapPickerOpen(true)}>
                      <MapPin size={14} /> Select Location on Map
                    </Btn>
                    {(hasCoords || form.googleMapsUrl) && (
                      <Btn
                        size="sm"
                        variant="ghost"
                        onClick={handleClearLocation}
                        className="text-rose-600 hover:bg-rose-50"
                      >
                        Clear
                      </Btn>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#e7eeeb] bg-white px-3.5 py-2.5 text-xs">
                {hasCoords ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-[#123b33]">Location pinned</span>
                      <p className="mt-0.5 truncate text-slate-500">
                        {selectedMapAddress || fullFormattedAddress || 'Pinned on OpenStreetMap'}
                      </p>
                    </div>
                    {previewMapsUrl && (
                      <a
                        href={previewMapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand-700 hover:underline"
                      >
                        <ExternalLink size={12} /> Open map
                      </a>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500">
                    No map pin selected yet. Click <strong>Select Location on Map</strong> or paste a Google Maps share link below.
                  </span>
                )}
              </div>

              <Field
                label="Google Maps share URL (Optional)"
                hint="Supports Google Maps links that contain coordinates. Short links may require picking the pin on the map."
              >
                <Input
                  disabled={!canUpdate}
                  value={form.googleMapsUrl}
                  onChange={(e) => handleMapUrlChange(e.target.value)}
                  placeholder="https://www.google.com/maps/@25.4358,81.8463,17z"
                />
              </Field>
              {mapLinkNotice && (
                <p className="text-xs font-medium text-amber-700">{mapLinkNotice}</p>
              )}
            </section>

            <div className="grid gap-4">
              <Field
                label="Opening hours"
                error={errors.openingHours}
                required
              >
                <Input
                  disabled={!canUpdate}
                  value={form.openingHours}
                  onChange={(e) => setForm((f) => ({ ...f, openingHours: e.target.value }))}
                  placeholder="Mon–Sat: 8:30 AM – 10:00 PM"
                />
              </Field>
              <Field label="Pharmacy description" required>
                <Textarea
                  disabled={!canUpdate}
                  value={form.about}
                  onChange={(e) => setForm((f) => ({ ...f, about: e.target.value }))}
                  placeholder="Describe your pharmacy services and specialties."
                />
              </Field>
            </div>

            {/* Optional Pharmacy Logo */}
            <div className="space-y-2 rounded-2xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  {displayedLogoSrc ? (
                    <img
                      src={displayedLogoSrc}
                      alt="Pharmacy logo preview"
                      onError={() => setLogoBroken(true)}
                      className="h-16 w-16 rounded-xl border border-[#d5e0db] bg-white object-cover"
                    />
                  ) : (
                    <img
                      src="/pharmacomply-logo.png"
                      alt="PharmaComply default logo"
                      className="h-16 w-16 rounded-xl object-contain"
                    />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#123b33]">
                      <span>Pharmacy logo (Optional)</span>
                      {pendingLogoFile && <Badge tone="amber">Preview — unsaved</Badge>}
                      {removeLogoPending && <Badge tone="rose">Removal pending</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {pendingLogoFile
                        ? `${pendingLogoFile.name} · ${formatFileSize(pendingLogoFile.size)} · Click "Save changes" to upload.`
                        : removeLogoPending
                          ? 'Saved logo will be removed when you click "Save changes".'
                          : isSupabaseProvider
                            ? hasSavedLogo
                              ? 'Saved in Supabase Storage (JPEG, PNG, or WebP, max 3 MB).'
                              : 'Optional — JPEG, PNG, or WebP up to 3 MB. Default PharmaComply icon shown if omitted.'
                            : profileImage
                              ? `${profileImage.name} · ${formatFileSize(profileImage.sizeBytes)}`
                              : 'Optional — PNG, JPG, or WebP up to 900 KB. Default PharmaComply icon shown if omitted.'}
                    </div>
                  </div>
                </div>
                {canUpdate && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#d5e0db] bg-white px-3.5 py-2 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={14} />{' '}
                      {displayedLogoSrc || hasSavedLogo ? 'Replace logo' : 'Upload logo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={saving}
                        onChange={handleImageUpload}
                      />
                    </label>
                    {hasPendingLogoChange && (
                      <Btn
                        size="sm"
                        secondary
                        disabled={saving}
                        onClick={handleCancelLogoSelection}
                      >
                        Cancel
                      </Btn>
                    )}
                    {!removeLogoPending && (displayedLogoSrc || hasSavedLogo) && (
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={saving}
                        onClick={handleRemoveLogo}
                        className="text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={14} /> Remove
                      </Btn>
                    )}
                  </div>
                )}
              </div>

              {uploadStage !== 'idle' && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-medium text-brand-700">
                    <span>
                      {uploadStage === 'uploading'
                        ? 'Uploading logo to Supabase Storage...'
                        : 'Saving pharmacy profile...'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100">
                    <div
                      className={`h-full rounded-full bg-brand-600 transition-all duration-300 ${
                        uploadStage === 'uploading' ? 'w-1/2 animate-pulse' : 'w-11/12'
                      }`}
                    />
                  </div>
                </div>
              )}

              {logoError && (
                <p className="text-xs font-medium text-rose-600">{logoError}</p>
              )}
            </div>

            {/* Store Photograph (Optional) */}
            <div className="space-y-2 rounded-2xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  {displayedStorePhotoSrc ? (
                    <img
                      src={displayedStorePhotoSrc}
                      alt="Store photograph preview"
                      onError={() => setStorePhotoBroken(true)}
                      className="h-16 w-24 shrink-0 rounded-xl border border-[#d5e0db] bg-white object-cover"
                    />
                  ) : (
                    <div className="grid h-16 w-24 shrink-0 place-items-center rounded-xl border border-[#dce6e1] bg-white text-slate-400">
                      <Store size={22} />
                    </div>
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#123b33]">
                      <span>Store Photograph (Optional)</span>
                      {storePhotoFile && <Badge tone="amber">Preview — unsaved</Badge>}
                      {removeStorePhotoPending && <Badge tone="rose">Removal pending</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {storePhotoFile
                        ? `${storePhotoFile.name} · ${formatFileSize(storePhotoFile.size)} · Click "Save changes" to upload.`
                        : removeStorePhotoPending
                          ? 'Saved store photograph will be removed when you click "Save changes".'
                          : 'Upload a photograph of your medical store. This image will be displayed on your public pharmacy website.'}
                    </div>
                  </div>
                </div>
                {canUpdate && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#d5e0db] bg-white px-3.5 py-2 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={14} />{' '}
                      {displayedStorePhotoSrc || hasSavedStorePhoto
                        ? 'Replace photo'
                        : 'Upload photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={saving}
                        onChange={handleStorePhotoSelect}
                      />
                    </label>
                    {hasPendingStorePhotoChange && (
                      <Btn
                        size="sm"
                        secondary
                        disabled={saving}
                        onClick={handleCancelStorePhotoSelection}
                      >
                        Cancel
                      </Btn>
                    )}
                    {!removeStorePhotoPending &&
                      (displayedStorePhotoSrc || hasSavedStorePhoto) && (
                        <Btn
                          size="sm"
                          variant="ghost"
                          disabled={saving}
                          onClick={handleRemoveStorePhoto}
                          className="text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 size={14} /> Remove
                        </Btn>
                      )}
                  </div>
                )}
              </div>

              {storePhotoError && (
                <p className="text-xs font-medium text-rose-600">{storePhotoError}</p>
              )}
            </div>

            {canUpdate && (
              <div className="flex justify-end">
                <Btn type="submit" loading={saving}>
                  {uploadStage === 'uploading'
                    ? 'Uploading images...'
                    : uploadStage === 'saving'
                      ? 'Saving changes...'
                      : 'Save changes'}
                </Btn>
              </div>
            )}
          </form>
        </Card>

        {/* Prominent Sticky Live Public Profile Preview */}
        <div className="space-y-5 xl:sticky xl:top-24 xl:self-start">
          <Card className="!p-5">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                Public profile preview
              </span>
              <Badge dot tone={activePharmacy.website.isPublished ? 'green' : 'amber'}>
                {activePharmacy.website.isPublished ? 'Published' : 'Draft'}
              </Badge>
            </div>

            <div className="overflow-hidden rounded-2xl border border-[#dce6e1] bg-white shadow-sm">
              <div className="relative h-32 w-full overflow-hidden bg-gradient-to-br from-[#0f342c] via-[#175142] to-brand-600">
                {displayedStorePhotoSrc && (
                  <img
                    src={displayedStorePhotoSrc}
                    alt={`${form.name || 'Pharmacy'} store photograph`}
                    onError={() => setStorePhotoBroken(true)}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
              <div className="px-6 pb-6">
                <div className="relative z-10 -mt-11 mb-4 flex items-end gap-4">
                  {displayedLogoSrc ? (
                    <img
                      src={displayedLogoSrc}
                      alt={form.name || 'Pharmacy logo'}
                      onError={() => setLogoBroken(true)}
                      className="h-20 w-20 shrink-0 rounded-2xl border-4 border-white bg-white object-cover shadow-md"
                    />
                  ) : (
                    <img
                      src="/pharmacomply-logo.png"
                      alt="PharmaComply"
                      className="h-20 w-20 shrink-0 rounded-2xl border-4 border-white bg-white object-contain p-1 shadow-md"
                    />
                  )}
                  <div className="min-w-0 pb-1">
                    <h3 className="truncate text-xl font-bold leading-tight text-[#123b33]">
                      {form.name || 'Pharmacy Name'}
                    </h3>
                    <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-brand-700">
                      <Globe size={13} className="shrink-0" />
                      <span className="truncate">/p/{form.slug || 'pharmacy-slug'}</span>
                    </div>
                  </div>
                </div>

                <p className="text-sm leading-6 text-slate-600">
                  {form.about || 'Add a short description about your pharmacy services and specialties.'}
                </p>

                <div className="mt-5 space-y-3 border-t border-[#e7eeeb] pt-4 text-sm text-[#23433c]">
                  <div className="flex items-start gap-3">
                    <MapPin size={16} className="mt-0.5 shrink-0 text-brand-600" />
                    <div className="min-w-0">
                      <span>{fullFormattedAddress || 'Add your street address, city, state, and PIN code'}</span>
                      {previewMapsUrl && (
                        <a
                          href={previewMapsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
                        >
                          <ExternalLink size={12} /> View directions on map
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Phone size={16} className="shrink-0 text-brand-600" />
                    <span className="font-medium">{form.phone || '—'}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Mail size={16} className="shrink-0 text-brand-600" />
                    <span className="truncate">{form.email || '—'}</span>
                  </div>
                  <div className="flex items-start gap-3">
                    <Clock size={16} className="mt-0.5 shrink-0 text-brand-600" />
                    <span>{form.openingHours || '—'}</span>
                  </div>
                </div>
              </div>
            </div>

            <p className="mt-3 text-[11px] text-slate-400">
              Live preview from your form inputs. Changes are not saved until you click Save changes.
            </p>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#123b33]">Profile completeness</h3>
              <span className="text-sm font-bold text-brand-700">
                <AnimatedNumber value={completeness.percentage} suffix="%" />
              </span>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-[#e9f1ee]">
              <div
                className="h-full rounded-full bg-brand-600 transition-[width] duration-700 ease-out"
                style={{ width: `${completeness.percentage}%` }}
              />
            </div>
            {completeness.missing.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-slate-500">
                {completeness.missing.map((item) => (
                  <li key={item}>• Missing required: {item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-emerald-700">
                All required profile fields are complete.
              </p>
            )}
            <p className="mt-2 text-[11px] text-slate-400">
              Logo and map pin are optional and do not affect this score.
            </p>
          </Card>
        </div>
      </div>

      <LocationPickerModal
        open={mapPickerOpen}
        onClose={() => setMapPickerOpen(false)}
        initialLat={form.latitude}
        initialLng={form.longitude}
        initialAddress={selectedMapAddress || fullFormattedAddress}
        onConfirm={handleLocationConfirmed}
      />
    </>
  );
}

export default function ProfilePage() {
  return (
    <PermissionGuard required={['profile.view']}>
      <ProfileContent />
    </PermissionGuard>
  );
}
