'use client';

import Link from 'next/link';
import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Edit3,
  Eye,
  FileText,
  Plus,
  Star,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import {
  DocumentViewerModal,
  DocumentViewerTarget,
} from '@/components/document-viewer-modal';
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
  Switch,
  Title,
} from '@/components/ui';
import { FEATURES } from '@/lib/features';
import { repositories } from '@/lib/repositories';
import {
  buildPharmacistCertificatePath,
  deletePrivateDocument,
  getDocumentFilenameFromPath,
  uploadPrivateDocument,
  validatePrivateDocumentFile,
} from '@/lib/supabase/documents';
import {
  deletePharmacyImage,
  uploadPharmacyImage,
  validatePharmacyImageFile,
} from '@/lib/supabase/storage';
import { DocumentAttachment, Pharmacist } from '@/lib/types';
import {
  daysUntil,
  formatDateDMY,
  formatFileSize,
  getLicenseStatus,
  readFileAsDataUrl,
  toDateInputValue,
} from '@/lib/utils';
import { validatePharmacistInput } from '@/lib/validation/schemas';

interface PharmacistForm {
  fullName: string;
  registrationNumber: string;
  qualification: string;
  phone: string;
  email: string;
  registrationValidUntil: string;
  isPrimary: boolean;
}

const emptyForm: PharmacistForm = {
  fullName: '',
  registrationNumber: '',
  qualification: 'B.Pharm',
  phone: '',
  email: '',
  registrationValidUntil: '',
  isPrimary: false,
};

function PharmacistsContent() {
  const toast = useToast();
  const {
    session,
    activePharmacy,
    activePharmacyId,
    can,
    isRealSuperAdmin,
    logAction,
    dataRevision,
  } = useWorkspace();
  const canManage = can('pharmacists.manage');

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<Pharmacist[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Pharmacist | null>(null);
  const [form, setForm] = useState<PharmacistForm>(emptyForm);
  const [photo, setPhoto] = useState<DocumentAttachment | null>(null);
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreviewUrl, setPendingPhotoPreviewUrl] = useState<string | null>(null);
  const [removePhotoPending, setRemovePhotoPending] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Record<string, boolean>>({});
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [document, setDocument] = useState<DocumentAttachment | null>(null);
  const [pendingCertFile, setPendingCertFile] = useState<File | null>(null);
  const [pendingCertPreviewUrl, setPendingCertPreviewUrl] = useState<string | null>(null);
  const [removeCertPending, setRemoveCertPending] = useState(false);
  const [certError, setCertError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [viewerDoc, setViewerDoc] = useState<DocumentViewerTarget | null>(null);

  const isSupa = session?.provider === 'supabase';

  useEffect(() => {
    return () => {
      if (pendingPhotoPreviewUrl) {
        URL.revokeObjectURL(pendingPhotoPreviewUrl);
      }
    };
  }, [pendingPhotoPreviewUrl]);

  useEffect(() => {
    return () => {
      if (pendingCertPreviewUrl) {
        URL.revokeObjectURL(pendingCertPreviewUrl);
      }
    };
  }, [pendingCertPreviewUrl]);

  const [deleteTarget, setDeleteTarget] = useState<Pharmacist | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<DocumentAttachment | null>(null);

  const load = useCallback(async () => {
    if (!activePharmacyId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setItems(await repositories.pharmacists.listByPharmacy(activePharmacyId));
    } finally {
      setLoading(false);
    }
  }, [activePharmacyId]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const expectedPharmacyId = isRealSuperAdmin ? undefined : (activePharmacyId ?? undefined);

  const clearPendingPhoto = () => {
    setPendingPhotoFile(null);
    setPendingPhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemovePhotoPending(false);
    setPhotoError(null);
  };

  const clearPendingCert = () => {
    setPendingCertFile(null);
    setPendingCertPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveCertPending(false);
    setCertError(null);
  };

  const closeViewer = () => {
    setViewerOpen(false);
    setViewerLoading(false);
    setViewerError(null);
    setViewerDoc(null);
  };

  const openSavedCertPreview = async (p: Pharmacist) => {
    if (!isSupa) {
      if (p.document) setPreviewDoc(p.document);
      return;
    }
    if (!p.certificatePath) return;
    setViewerOpen(true);
    setViewerLoading(true);
    setViewerError(null);
    setViewerDoc(null);
    try {
      const res = await fetch('/api/admin/documents/signed-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'pharmacist', entityId: p.id }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        signedUrl?: string;
        downloadUrl?: string;
        fileName?: string;
        mimeType?: string;
        expiresIn?: number;
      };
      if (!res.ok || !body.signedUrl) {
        throw new Error(body.error || 'Unable to generate secure preview link.');
      }
      setViewerDoc({
        title: `Registration certificate — ${p.fullName}`,
        subtitle: `Reg. ${p.registrationNumber}`,
        fileName: body.fileName || getDocumentFilenameFromPath(p.certificatePath),
        mimeType: body.mimeType || 'application/octet-stream',
        url: body.signedUrl,
        downloadUrl: body.downloadUrl,
        expiresIn: body.expiresIn,
      });
    } catch (err) {
      setViewerError(err instanceof Error ? err.message : 'Unable to preview certificate.');
    } finally {
      setViewerLoading(false);
    }
  };

  const openPendingCertPreview = () => {
    if (isSupa) {
      if (pendingCertFile && pendingCertPreviewUrl) {
        setViewerError(null);
        setViewerLoading(false);
        setViewerDoc({
          title: `Unsaved preview — ${form.fullName || 'Pharmacist'}`,
          subtitle: 'Not yet uploaded',
          fileName: pendingCertFile.name,
          mimeType: pendingCertFile.type,
          url: pendingCertPreviewUrl,
        });
        setViewerOpen(true);
        return;
      }
      if (editing?.certificatePath) {
        void openSavedCertPreview(editing);
      }
      return;
    }
    if (document) setPreviewDoc(document);
  };

  const openAdd = () => {
    setEditing(null);
    setForm({ ...emptyForm, isPrimary: items.length === 0 });
    setPhoto(null);
    clearPendingPhoto();
    setDocument(null);
    clearPendingCert();
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (p: Pharmacist) => {
    setEditing(p);
    setForm({
      fullName: p.fullName,
      registrationNumber: p.registrationNumber,
      qualification: p.qualification,
      phone: p.phone,
      email: p.email,
      registrationValidUntil: toDateInputValue(p.registrationValidUntil),
      isPrimary: p.isPrimary,
    });
    setPhoto(p.photo ?? null);
    clearPendingPhoto();
    setDocument(p.document ?? null);
    clearPendingCert();
    setErrors({});
    setModalOpen(true);
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);

    if (isSupa) {
      const validationErr = validatePharmacyImageFile(file);
      if (validationErr) {
        setPhotoError(validationErr);
        toast.error('Invalid image', validationErr);
        return;
      }
      const previewUrl = URL.createObjectURL(file);
      setPendingPhotoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return previewUrl;
      });
      setPendingPhotoFile(file);
      setRemovePhotoPending(false);
      toast.info('Photo preview ready', 'Save changes to upload this photograph.');
      return;
    }

    if (!file.type.startsWith('image/')) {
      toast.error('Invalid image', 'Select a PNG, JPG, or WebP photograph.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file, 800 * 1024);
      setPhoto({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataUrl,
        uploadedAt: new Date().toISOString(),
      });
    } catch (err) {
      toast.error('Upload failed', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleRemovePhoto = () => {
    if (isSupa) {
      if (pendingPhotoFile) {
        clearPendingPhoto();
        return;
      }
      setRemovePhotoPending(true);
      setPhotoError(null);
      return;
    }
    setPhoto(null);
  };

  const handleCertificateUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCertError(null);

    if (isSupa) {
      const err = validatePrivateDocumentFile(file);
      if (err) {
        setCertError(err);
        toast.error('Invalid file', err);
        return;
      }
      const blobUrl = URL.createObjectURL(file);
      setPendingCertPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setPendingCertFile(file);
      setRemoveCertPending(false);
      toast.info('Certificate selected', 'Save changes to upload securely.');
      return;
    }

    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
      toast.error('Invalid file', 'Upload a PDF or image certificate.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file, 1.2 * 1024 * 1024);
      setDocument({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataUrl,
        uploadedAt: new Date().toISOString(),
      });
    } catch (err) {
      toast.error('Upload failed', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleRemoveCert = () => {
    if (isSupa) {
      if (pendingCertFile) {
        clearPendingCert();
        return;
      }
      setRemoveCertPending(true);
      setCertError(null);
      return;
    }
    setDocument(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePharmacyId || !canManage) return;
    const parsed = validatePharmacistInput(form, {
      allowMissingContactFields: session?.provider === 'supabase',
    });
    if (!parsed.success) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    setPhotoError(null);
    setSaving(true);

    const previousPhotoPath = editing?.photoPath ?? null;
    const previousCertPath = editing?.certificatePath ?? null;
    let newlyUploadedPath: string | null = null;
    let newlyUploadedCertPath: string | null = null;
    let currentStage: 'uploading' | 'saving' = 'saving';

    try {
      let nextPhotoPath: string | null | undefined = undefined;
      let nextCertPath: string | null | undefined = undefined;
      if (isSupa) {
        if (pendingPhotoFile) {
          currentStage = 'uploading';
          setUploadStage('uploading');
          const uploaded = await uploadPharmacyImage(
            activePharmacyId,
            'pharmacists',
            pendingPhotoFile,
          );
          newlyUploadedPath = uploaded.path;
          nextPhotoPath = uploaded.path;
        } else if (removePhotoPending) {
          nextPhotoPath = null;
        }

        if (editing && pendingCertFile) {
          currentStage = 'uploading';
          setUploadStage('uploading');
          const certTarget = buildPharmacistCertificatePath(
            activePharmacyId,
            editing.id,
            pendingCertFile,
          );
          const certUploaded = await uploadPrivateDocument(certTarget, pendingCertFile);
          newlyUploadedCertPath = certUploaded.path;
          nextCertPath = certUploaded.path;
        } else if (editing && removeCertPending) {
          nextCertPath = null;
        }
      }

      currentStage = 'saving';
      setUploadStage('saving');
      let savedRecord: Pharmacist;
      if (editing) {
        savedRecord = await repositories.pharmacists.update(
          editing.id,
          {
            ...parsed.data,
            ...(isSupa
              ? {
                  ...(nextPhotoPath !== undefined ? { photoPath: nextPhotoPath } : {}),
                  ...(nextCertPath !== undefined ? { certificatePath: nextCertPath } : {}),
                }
              : { photo, document }),
          },
          expectedPharmacyId,
        );
        if (!isSupa) {
          await logAction({
            pharmacyId: activePharmacyId,
            action: 'pharmacist.updated',
            module: 'pharmacists',
            entityType: 'pharmacist',
            entityId: savedRecord.id,
            summary: `Updated pharmacist "${savedRecord.fullName}" (${savedRecord.registrationNumber}).`,
          });
        }
      } else {
        savedRecord = await repositories.pharmacists.create({
          pharmacyId: activePharmacyId,
          ...parsed.data,
          ...(isSupa
            ? nextPhotoPath !== undefined
              ? { photoPath: nextPhotoPath }
              : {}
            : { photo, document }),
        });

        if (isSupa && pendingCertFile) {
          currentStage = 'uploading';
          setUploadStage('uploading');
          const certTarget = buildPharmacistCertificatePath(
            activePharmacyId,
            savedRecord.id,
            pendingCertFile,
          );
          const certUploaded = await uploadPrivateDocument(certTarget, pendingCertFile);
          newlyUploadedCertPath = certUploaded.path;
          savedRecord = await repositories.pharmacists.update(
            savedRecord.id,
            { certificatePath: certUploaded.path },
            expectedPharmacyId,
          );
        }

        if (!isSupa) {
          await logAction({
            pharmacyId: activePharmacyId,
            action: 'pharmacist.created',
            module: 'pharmacists',
            entityType: 'pharmacist',
            entityId: savedRecord.id,
            summary: `Added pharmacist "${savedRecord.fullName}" (${savedRecord.registrationNumber}).`,
          });
        }
      }

      if (
        isSupa &&
        previousPhotoPath &&
        nextPhotoPath !== undefined &&
        previousPhotoPath !== nextPhotoPath
      ) {
        const cleanup = await deletePharmacyImage(previousPhotoPath);
        if (!cleanup.ok && cleanup.error) {
          console.warn('[pharmacist photo cleanup] old object not removed:', cleanup.error);
        }
      }
      if (
        isSupa &&
        previousCertPath &&
        nextCertPath !== undefined &&
        previousCertPath !== nextCertPath
      ) {
        const certCleanup = await deletePrivateDocument(previousCertPath);
        if (!certCleanup.ok && certCleanup.error) {
          console.warn('[pharmacist cert cleanup] old object not removed:', certCleanup.error);
        }
      }

      clearPendingPhoto();
      clearPendingCert();
      setBrokenPhotoIds((prev) => {
        const next = { ...prev };
        delete next[savedRecord.id];
        return next;
      });

      toast.success(
        editing ? 'Pharmacist updated' : 'Pharmacist added',
        savedRecord.fullName,
      );
      setModalOpen(false);
      await load();
    } catch (err) {
      if (newlyUploadedPath) {
        await deletePharmacyImage(newlyUploadedPath);
      }
      if (newlyUploadedCertPath) {
        await deletePrivateDocument(newlyUploadedCertPath);
      }
      const message = err instanceof Error ? err.message : 'Unable to save pharmacist.';
      if (currentStage === 'uploading') {
        if (pendingCertFile) setCertError(message);
        else setPhotoError(message);
      }
      toast.error('Save failed', message);
    } finally {
      setUploadStage('idle');
      setSaving(false);
    }
  };

  const makePrimary = async (p: Pharmacist) => {
    if (!canManage || !activePharmacyId || p.isPrimary) return;
    try {
      await repositories.pharmacists.update(p.id, { isPrimary: true }, expectedPharmacyId);
      if (session?.provider !== 'supabase') {
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'pharmacist.primary_changed',
          module: 'pharmacists',
          entityType: 'pharmacist',
          entityId: p.id,
          summary: `Set "${p.fullName}" as primary pharmacist.`,
        });
      }
      toast.success('Primary pharmacist updated', p.fullName);
      await load();
    } catch (err) {
      toast.error('Update failed', err instanceof Error ? err.message : 'Unable to update primary pharmacist.');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || !activePharmacyId || !canManage) return;
    setDeleting(true);
    try {
      await repositories.pharmacists.delete(deleteTarget.id, expectedPharmacyId);
      if (session?.provider !== 'supabase') {
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'pharmacist.removed',
          module: 'pharmacists',
          entityType: 'pharmacist',
          entityId: deleteTarget.id,
          summary: `Removed pharmacist "${deleteTarget.fullName}".`,
        });
      }
      toast.success('Pharmacist removed', deleteTarget.fullName);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error('Remove failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingState label="Loading pharmacists..." />;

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
        eyebrow={`Settings · Pharmacists (${items.length})`}
        title="Pharmacist information"
        desc={`Manage multiple registered pharmacists, photos, certificates, and primary designation for ${activePharmacy?.name ?? 'your pharmacy'}.`}
        action={
          canManage && (
            <Btn onClick={openAdd}>
              <Plus size={16} /> Add pharmacist
            </Btn>
          )
        }
      />

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<UserRound size={24} />}
            title="No pharmacists registered"
            description="Add an appointed pharmacist with registration certificate and optional photograph."
            action={
              canManage ? (
                <Btn onClick={openAdd}>
                  <Plus size={16} /> Add pharmacist
                </Btn>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((p) => {
            const validStatus = getLicenseStatus(p.registrationValidUntil);
            const days = daysUntil(p.registrationValidUntil);
            return (
              <Card key={p.id} className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {!brokenPhotoIds[p.id] && (p.photoUrl || p.photo?.dataUrl) ? (
                        <img
                          src={p.photoUrl ?? p.photo?.dataUrl}
                          alt={p.fullName}
                          onError={() =>
                            setBrokenPhotoIds((prev) => ({ ...prev, [p.id]: true }))
                          }
                          className="h-12 w-12 shrink-0 rounded-xl border border-[#d5e0db] bg-white object-cover"
                        />
                      ) : (
                        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                          <UserRound size={20} />
                        </div>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-base text-[#123b33]">{p.fullName}</b>
                          {p.isPrimary && (
                            <Badge tone="teal">
                              <Star size={11} /> Primary
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {p.qualification} · Reg. {p.registrationNumber}
                        </div>
                      </div>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1">
                        {!p.isPrimary && (
                          <button
                            type="button"
                            title="Set as primary pharmacist"
                            aria-label={`Set ${p.fullName} as primary`}
                            onClick={() => makePrimary(p)}
                            className="rounded-lg p-2 text-slate-400 hover:bg-brand-50 hover:text-brand-700"
                          >
                            <Star size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Edit ${p.fullName}`}
                          onClick={() => openEdit(p)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${p.fullName}`}
                          onClick={() => setDeleteTarget(p)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>

                  <dl className="mt-4 grid gap-2 rounded-xl bg-[#f7faf8] p-3.5 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-slate-400">Phone</dt>
                      <dd className="mt-0.5 font-semibold text-[#123b33]">
                        {p.phone?.trim() || (
                          <span className="font-normal text-slate-400">Not provided</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Email</dt>
                      <dd className="mt-0.5 truncate font-semibold text-[#123b33]">
                        {p.email?.trim() || (
                          <span className="font-normal text-slate-400">Not provided</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Registration valid until</dt>
                      <dd className="mt-0.5 font-semibold text-[#123b33]">
                        {p.registrationValidUntil ? (
                          formatDateDMY(p.registrationValidUntil)
                        ) : (
                          <span className="font-normal text-slate-400">Not provided</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Validity status</dt>
                      <dd className="mt-0.5">
                        {validStatus === 'expired' ? (
                          <Badge tone="rose">Expired</Badge>
                        ) : validStatus === 'expiring_soon' ? (
                          <Badge tone="amber">{days}d left</Badge>
                        ) : validStatus === 'valid' ? (
                          <Badge tone="green">Valid</Badge>
                        ) : (
                          <Badge tone="slate">Not provided</Badge>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf2f0] pt-3 text-xs">
                  {isSupa ? (
                    p.certificatePath ? (
                      <button
                        type="button"
                        onClick={() => void openSavedCertPreview(p)}
                        className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline"
                      >
                        <FileText size={14} /> {getDocumentFilenameFromPath(p.certificatePath)}
                        <Eye size={13} /> Preview
                      </button>
                    ) : (
                      <span className="text-slate-400">No certificate uploaded</span>
                    )
                  ) : p.document ? (
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(p.document!)}
                      className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline"
                    >
                      <FileText size={14} /> {p.document.name}
                      <Eye size={13} /> Preview
                    </button>
                  ) : (
                    <span className="text-slate-400">No certificate uploaded</span>
                  )}
                  <span className="text-[11px] text-slate-400">
                    Photo: {p.photoUrl || p.photo ? 'Uploaded' : 'Not uploaded'}
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit pharmacist' : 'Add pharmacist'}
        maxWidth="max-w-xl"
        footer={
          <>
            <Btn secondary onClick={() => setModalOpen(false)}>
              Cancel
            </Btn>
            <Btn loading={saving} onClick={handleSave}>
              {uploadStage === 'uploading'
                ? 'Uploading photo...'
                : editing
                  ? 'Save changes'
                  : 'Add pharmacist'}
            </Btn>
          </>
        }
      >
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={errors.fullName} required>
            <Input
              value={form.fullName}
              onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
            />
          </Field>
          <Field label="Registration number" error={errors.registrationNumber} required>
            <Input
              value={form.registrationNumber}
              onChange={(e) => setForm((f) => ({ ...f, registrationNumber: e.target.value }))}
              placeholder="UPP/2018/04521"
            />
          </Field>
          <Field label="Qualification" error={errors.qualification} required>
            <Input
              value={form.qualification}
              onChange={(e) => setForm((f) => ({ ...f, qualification: e.target.value }))}
              placeholder="B.Pharm / D.Pharm / M.Pharm"
            />
          </Field>
          <Field label="Registration valid until" error={errors.registrationValidUntil} required>
            <Input
              type="date"
              value={form.registrationValidUntil}
              onChange={(e) => setForm((f) => ({ ...f, registrationValidUntil: e.target.value }))}
            />
          </Field>
          <Field label="Phone number" error={errors.phone} required>
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </Field>
          <Field label="Email address" error={errors.email} required>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </Field>

          <div className="sm:col-span-2">
            <Switch
              checked={form.isPrimary}
              onChange={(next) => setForm((f) => ({ ...f, isPrimary: next }))}
              label="Primary pharmacist"
              description="Designate as the main appointed pharmacist for this pharmacy."
            />
          </div>

          {/* Photograph upload */}
          <div className="space-y-2 rounded-xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-3.5 sm:col-span-2">
            {(() => {
              const modalPhotoSrc = isSupa
                ? removePhotoPending
                  ? null
                  : pendingPhotoPreviewUrl || editing?.photoUrl || null
                : photo?.dataUrl || null;
              const hasSavedPhoto = isSupa
                ? Boolean(editing?.photoPath && editing?.photoUrl)
                : Boolean(photo);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {modalPhotoSrc ? (
                      <img
                        src={modalPhotoSrc}
                        alt="Pharmacist preview"
                        className="h-12 w-12 rounded-lg border border-[#d5e0db] bg-white object-cover"
                      />
                    ) : (
                      <div className="grid h-12 w-12 place-items-center rounded-lg bg-brand-100 text-brand-700">
                        <Camera size={18} />
                      </div>
                    )}
                    <div className="text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <b className="text-[#123b33]">Pharmacist photograph</b>
                        {pendingPhotoFile && <Badge tone="amber">Preview — unsaved</Badge>}
                        {removePhotoPending && <Badge tone="rose">Removal pending</Badge>}
                      </div>
                      <span className="text-slate-500">
                        {pendingPhotoFile
                          ? `${pendingPhotoFile.name} (${formatFileSize(pendingPhotoFile.size)}) · Save to upload.`
                          : removePhotoPending
                            ? 'Saved photograph will be removed on save.'
                            : isSupa
                              ? hasSavedPhoto
                                ? 'Saved in Supabase Storage (JPEG, PNG, or WebP, max 3 MB).'
                                : 'JPEG, PNG, or WebP up to 3 MB'
                              : photo
                                ? `${photo.name} (${formatFileSize(photo.sizeBytes)})`
                                : 'PNG or JPG up to 800 KB'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#d5e0db] bg-white px-3 py-1.5 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={13} />{' '}
                      {modalPhotoSrc || hasSavedPhoto ? 'Replace' : 'Upload'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={saving}
                        onChange={handlePhotoUpload}
                      />
                    </label>
                    {isSupa && (pendingPhotoFile || removePhotoPending) && (
                      <Btn
                        size="sm"
                        secondary
                        disabled={saving}
                        onClick={clearPendingPhoto}
                      >
                        Cancel
                      </Btn>
                    )}
                    {!removePhotoPending && (modalPhotoSrc || hasSavedPhoto) && (
                      <button
                        type="button"
                        disabled={saving}
                        aria-label="Remove pharmacist photograph"
                        onClick={handleRemovePhoto}
                        className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {uploadStage === 'uploading' && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100">
                <div className="h-full w-1/2 animate-pulse rounded-full bg-brand-600" />
              </div>
            )}
            {photoError && <p className="text-xs font-medium text-rose-600">{photoError}</p>}
          </div>

          {/* Registration Certificate upload */}
          {FEATURES.showPharmacistCertificateUpload && (
            <div className="space-y-2 rounded-xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-3.5 sm:col-span-2">
            {(() => {
              const hasSavedCert = isSupa
                ? Boolean(editing?.certificatePath)
                : Boolean(document);
              const hasActiveCert = isSupa
                ? !removeCertPending && (Boolean(pendingCertFile) || hasSavedCert)
                : Boolean(document);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs">
                    <b className="block text-[#123b33]">Registration certificate (private)</b>
                    <span className="text-slate-500">
                      {pendingCertFile
                        ? `${pendingCertFile.name} (${formatFileSize(pendingCertFile.size)}) · Save to upload.`
                        : removeCertPending
                          ? 'Saved certificate will be removed on save.'
                          : isSupa
                            ? editing?.certificatePath
                              ? `${getDocumentFilenameFromPath(editing.certificatePath)} · Private storage`
                              : 'PDF, PNG, or JPG up to 5 MB (private storage)'
                            : document
                              ? `${document.name} (${formatFileSize(document.sizeBytes)})`
                              : 'PDF, PNG, or JPG up to 1.2 MB'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {hasActiveCert && (
                      <Btn size="sm" secondary onClick={openPendingCertPreview}>
                        <Eye size={13} /> Preview
                      </Btn>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#d5e0db] bg-white px-3 py-1.5 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={13} /> {hasActiveCert ? 'Replace' : 'Upload'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,application/pdf"
                        className="hidden"
                        disabled={saving}
                        onChange={handleCertificateUpload}
                      />
                    </label>
                    {isSupa && (pendingCertFile || removeCertPending) && (
                      <Btn size="sm" secondary disabled={saving} onClick={clearPendingCert}>
                        Cancel
                      </Btn>
                    )}
                    {hasActiveCert && (
                      <button
                        type="button"
                        disabled={saving}
                        aria-label="Remove registration certificate"
                        onClick={handleRemoveCert}
                        className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {certError && <p className="text-xs font-medium text-rose-600">{certError}</p>}
            </div>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Remove pharmacist"
        confirmLabel="Remove"
        loading={deleting}
        message={`Permanently remove "${deleteTarget?.fullName ?? ''}" (${deleteTarget?.registrationNumber ?? ''}) from this pharmacy?`}
      />

      <DocumentViewerModal
        open={viewerOpen}
        onClose={closeViewer}
        loading={viewerLoading}
        error={viewerError}
        document={viewerDoc}
      />

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.name ?? 'Certificate preview'}
        maxWidth="max-w-3xl"
      >
        {previewDoc?.mimeType.startsWith('image/') ? (
          <img
            src={previewDoc.dataUrl}
            alt={previewDoc.name}
            className="mx-auto max-h-[65vh] rounded-xl object-contain"
          />
        ) : previewDoc ? (
          <iframe
            src={previewDoc.dataUrl}
            title={previewDoc.name}
            className="h-[65vh] w-full rounded-xl border border-[#e4ece8]"
          />
        ) : null}
      </Modal>
    </>
  );
}

export default function PharmacistsPage() {
  return (
    <PermissionGuard required={['pharmacists.view']}>
      <PharmacistsContent />
    </PermissionGuard>
  );
}
