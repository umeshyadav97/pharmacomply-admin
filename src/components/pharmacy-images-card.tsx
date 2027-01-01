'use client';

import { ChangeEvent, useEffect, useState } from 'react';
import { Image as ImageIcon, Store, Trash2, Upload } from 'lucide-react';
import { useToast } from '@/components/toast-provider';
import { Badge, Btn, Card } from '@/components/ui';
import { repositories } from '@/lib/repositories';
import {
  deletePharmacyImage,
  uploadCanonicalPharmacyImage,
  validatePharmacyImageFile,
} from '@/lib/supabase/storage';
import { Pharmacy } from '@/lib/types';
import { formatFileSize, readFileAsDataUrl } from '@/lib/utils';

type ImageKind = 'logo' | 'store';

interface SlotConfig {
  kind: ImageKind;
  title: string;
  description: string;
  storageHint: string;
}

const SLOTS: SlotConfig[] = [
  {
    kind: 'logo',
    title: 'Pharmacy Logo',
    description: 'Brand logo displayed on your pharmacy profile.',
    storageHint: 'logo/logo.webp',
  },
  {
    kind: 'store',
    title: 'Store Photograph',
    description: 'Front or interior photo of your medical store.',
    storageHint: 'store/store-photo.webp',
  },
];

export function PharmacyImagesCard({
  pharmacy,
  isSupabaseProvider,
  canUpdate,
  isSuperAdmin,
  onUpdated,
  onAudit,
}: {
  pharmacy: Pharmacy;
  isSupabaseProvider: boolean;
  canUpdate: boolean;
  isSuperAdmin: boolean;
  onUpdated: () => Promise<void>;
  onAudit: (summary: string, entityId: string) => Promise<void>;
}) {
  const toast = useToast();

  const [pendingFiles, setPendingFiles] = useState<Record<ImageKind, File | null>>({
    logo: null,
    store: null,
  });
  const [previewUrls, setPreviewUrls] = useState<Record<ImageKind, string | null>>({
    logo: null,
    store: null,
  });
  const [errors, setErrors] = useState<Record<ImageKind, string | null>>({
    logo: null,
    store: null,
  });
  const [busyKind, setBusyKind] = useState<ImageKind | null>(null);
  const [stage, setStage] = useState<'idle' | 'uploading' | 'saving' | 'removing'>('idle');
  const [brokenSaved, setBrokenSaved] = useState<Record<ImageKind, boolean>>({
    logo: false,
    store: false,
  });
  const [cacheVersion, setCacheVersion] = useState<Record<ImageKind, number>>({
    logo: 0,
    store: 0,
  });

  useEffect(() => {
    setBrokenSaved({ logo: false, store: false });
    setErrors({ logo: null, store: null });
    setPendingFiles({ logo: null, store: null });
    setPreviewUrls((prev) => {
      if (prev.logo) URL.revokeObjectURL(prev.logo);
      if (prev.store) URL.revokeObjectURL(prev.store);
      return { logo: null, store: null };
    });
  }, [pharmacy.id]);

  useEffect(() => {
    return () => {
      if (previewUrls.logo) URL.revokeObjectURL(previewUrls.logo);
      if (previewUrls.store) URL.revokeObjectURL(previewUrls.store);
    };
  }, [previewUrls.logo, previewUrls.store]);

  const context = {
    actorRoleId: (isSuperAdmin ? 'super_admin' : 'pharmacy_owner') as
      | 'super_admin'
      | 'pharmacy_owner',
    expectedPharmacyId: isSuperAdmin ? undefined : pharmacy.id,
  };

  const getSavedUrl = (kind: ImageKind): string | null => {
    if (brokenSaved[kind]) return null;
    if (isSupabaseProvider) {
      const base = kind === 'logo' ? pharmacy.logoUrl : pharmacy.storePhotoUrl;
      if (!base) return null;
      const v = cacheVersion[kind];
      return v ? `${base}${base.includes('?') ? '&' : '?'}v=${v}` : base;
    }
    return kind === 'logo'
      ? pharmacy.profileImage?.dataUrl ?? null
      : pharmacy.storePhotoUrl ?? null;
  };

  const getSavedPath = (kind: ImageKind): string | null =>
    kind === 'logo' ? pharmacy.logoPath ?? null : pharmacy.storePhotoPath ?? null;

  const handleSelect = (kind: ImageKind, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validationError = validatePharmacyImageFile(file);
    if (validationError) {
      setErrors((prev) => ({ ...prev, [kind]: validationError }));
      toast.error('Invalid image', validationError);
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    setPreviewUrls((prev) => {
      if (prev[kind]) URL.revokeObjectURL(prev[kind]!);
      return { ...prev, [kind]: blobUrl };
    });
    setPendingFiles((prev) => ({ ...prev, [kind]: file }));
    setErrors((prev) => ({ ...prev, [kind]: null }));
    setBrokenSaved((prev) => ({ ...prev, [kind]: false }));
  };

  const handleCancel = (kind: ImageKind) => {
    setPendingFiles((prev) => ({ ...prev, [kind]: null }));
    setPreviewUrls((prev) => {
      if (prev[kind]) URL.revokeObjectURL(prev[kind]!);
      return { ...prev, [kind]: null };
    });
    setErrors((prev) => ({ ...prev, [kind]: null }));
  };

  const handleSave = async (kind: ImageKind) => {
    const file = pendingFiles[kind];
    if (!file || !canUpdate) return;

    const label = kind === 'logo' ? 'Pharmacy Logo' : 'Store Photograph';
    setBusyKind(kind);
    setErrors((prev) => ({ ...prev, [kind]: null }));

    let uploadedNewPath: string | null = null;
    const previousPath = getSavedPath(kind);

    try {
      if (isSupabaseProvider) {
        setStage('uploading');
        const uploaded = await uploadCanonicalPharmacyImage(pharmacy.id, kind, file);
        uploadedNewPath = uploaded.path;

        setStage('saving');
        await repositories.pharmacies.updateProfile(
          pharmacy.id,
          kind === 'logo'
            ? { logoPath: uploaded.path }
            : { storePhotoPath: uploaded.path },
          context,
        );

        // If an older non-canonical file path existed previously, remove it safely after DB save.
        if (previousPath && previousPath !== uploaded.path) {
          await deletePharmacyImage(previousPath);
        }

        setCacheVersion((prev) => ({ ...prev, [kind]: Date.now() }));
      } else {
        setStage('saving');
        const dataUrl = await readFileAsDataUrl(file, 900 * 1024);
        await repositories.pharmacies.updateProfile(
          pharmacy.id,
          kind === 'logo'
            ? {
                profileImage: {
                  name: file.name,
                  mimeType: file.type,
                  sizeBytes: file.size,
                  dataUrl,
                  uploadedAt: new Date().toISOString(),
                },
              }
            : { storePhotoUrl: dataUrl },
          context,
        );
      }

      handleCancel(kind);
      setBrokenSaved((prev) => ({ ...prev, [kind]: false }));
      await onAudit(`Updated ${label.toLowerCase()} for "${pharmacy.name}".`, pharmacy.id);
      await onUpdated();
      toast.success(`${label} saved`, `${label} updated successfully.`);
    } catch (err) {
      // Clean up newly uploaded orphan file only if DB failed and it wasn't overwriting the saved path.
      if (uploadedNewPath && uploadedNewPath !== previousPath) {
        await deletePharmacyImage(uploadedNewPath);
      }
      const message = err instanceof Error ? err.message : `Unable to save ${label.toLowerCase()}.`;
      setErrors((prev) => ({ ...prev, [kind]: message }));
      toast.error('Upload failed', message);
    } finally {
      setBusyKind(null);
      setStage('idle');
    }
  };

  const handleRemove = async (kind: ImageKind) => {
    if (!canUpdate) return;
    const label = kind === 'logo' ? 'Pharmacy Logo' : 'Store Photograph';
    const existingPath = getSavedPath(kind);

    setBusyKind(kind);
    setStage('removing');
    setErrors((prev) => ({ ...prev, [kind]: null }));

    try {
      if (isSupabaseProvider) {
        await repositories.pharmacies.updateProfile(
          pharmacy.id,
          kind === 'logo' ? { logoPath: null } : { storePhotoPath: null },
          context,
        );
        if (existingPath) {
          await deletePharmacyImage(existingPath);
        }
        setCacheVersion((prev) => ({ ...prev, [kind]: Date.now() }));
      } else {
        await repositories.pharmacies.updateProfile(
          pharmacy.id,
          kind === 'logo' ? { profileImage: null } : { storePhotoUrl: null },
          context,
        );
      }

      handleCancel(kind);
      await onAudit(`Removed ${label.toLowerCase()} for "${pharmacy.name}".`, pharmacy.id);
      await onUpdated();
      toast.success(`${label} removed`, `${label} was removed from this pharmacy.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : `Unable to remove ${label.toLowerCase()}.`;
      setErrors((prev) => ({ ...prev, [kind]: message }));
      toast.error('Remove failed', message);
    } finally {
      setBusyKind(null);
      setStage('idle');
    }
  };

  return (
    <Card>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
            <ImageIcon size={19} />
          </span>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-brand-600">
              Pharmacy Setting
            </div>
            <h2 className="font-bold text-[#123b33]">Images</h2>
          </div>
        </div>
        <span className="text-[11px] text-slate-400">JPEG, PNG, WebP · max 3 MB</span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {SLOTS.map((slot) => {
          const pendingFile = pendingFiles[slot.kind];
          const pendingPreview = previewUrls[slot.kind];
          const savedSrc = getSavedUrl(slot.kind);
          const displayedSrc = pendingPreview || savedSrc;
          const isBusy = busyKind === slot.kind;
          const hasSaved = Boolean(getSavedPath(slot.kind) || savedSrc);

          return (
            <div
              key={slot.kind}
              className="flex flex-col justify-between gap-3 rounded-xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-4"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#123b33]">{slot.title}</h3>
                    <p className="text-[11px] text-slate-500">{slot.description}</p>
                  </div>
                  {pendingFile ? (
                    <Badge tone="amber">Unsaved preview</Badge>
                  ) : hasSaved ? (
                    <Badge dot tone="green">
                      Saved
                    </Badge>
                  ) : (
                    <Badge tone="slate">Not uploaded</Badge>
                  )}
                </div>

                <div className="flex h-36 w-full items-center justify-center overflow-hidden rounded-xl border border-[#dce6e1] bg-white">
                  {displayedSrc ? (
                    <img
                      src={displayedSrc}
                      alt={slot.title}
                      onError={() => {
                        if (!pendingPreview) {
                          setBrokenSaved((prev) => ({ ...prev, [slot.kind]: true }));
                        }
                      }}
                      className={
                        slot.kind === 'logo'
                          ? 'h-full w-full object-contain p-3'
                          : 'h-full w-full object-cover'
                      }
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-slate-400">
                      {slot.kind === 'logo' ? (
                        <img
                          src="/pharmacomply-logo.png"
                          alt="Default logo"
                          className="h-12 w-12 object-contain opacity-65"
                        />
                      ) : (
                        <Store size={28} />
                      )}
                      <span className="text-[11px]">No {slot.title.toLowerCase()} uploaded</span>
                    </div>
                  )}
                </div>

                {pendingFile && (
                  <p className="text-[11px] text-slate-600">
                    Selected: <strong>{pendingFile.name}</strong> ({formatFileSize(pendingFile.size)})
                  </p>
                )}

                {isBusy && stage !== 'idle' && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-brand-700">
                      {stage === 'uploading'
                        ? 'Uploading image to Supabase Storage...'
                        : stage === 'removing'
                          ? 'Removing image...'
                          : 'Saving image path...'}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100">
                      <div className="h-full w-2/3 animate-pulse rounded-full bg-brand-600" />
                    </div>
                  </div>
                )}

                {errors[slot.kind] && (
                  <p className="text-[11px] font-medium text-rose-600">{errors[slot.kind]}</p>
                )}
              </div>

              {canUpdate && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e4ece8] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#d5e0db] bg-white px-3 py-1.5 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={13} />
                      {displayedSrc ? 'Replace' : 'Upload'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={Boolean(busyKind)}
                        onChange={(e) => handleSelect(slot.kind, e)}
                      />
                    </label>
                    {pendingFile && (
                      <>
                        <Btn
                          size="sm"
                          loading={isBusy}
                          disabled={Boolean(busyKind) && !isBusy}
                          onClick={() => void handleSave(slot.kind)}
                        >
                          Save
                        </Btn>
                        <Btn
                          size="sm"
                          secondary
                          disabled={isBusy}
                          onClick={() => handleCancel(slot.kind)}
                        >
                          Cancel
                        </Btn>
                      </>
                    )}
                  </div>
                  {!pendingFile && hasSaved && (
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(busyKind)}
                      onClick={() => void handleRemove(slot.kind)}
                      className="text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 size={13} /> Remove
                    </Btn>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
