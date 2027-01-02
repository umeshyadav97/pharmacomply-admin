'use client';

import Link from 'next/link';
import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Edit3,
  Eye,
  FileCheck2,
  FileText,
  Plus,
  Trash2,
  Upload,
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
  Textarea,
  Title,
} from '@/components/ui';
import { FEATURES } from '@/lib/features';
import { repositories } from '@/lib/repositories';
import {
  buildLicenseDocumentPath,
  deletePrivateDocument,
  getDocumentFilenameFromPath,
  uploadPrivateDocument,
  validatePrivateDocumentFile,
} from '@/lib/supabase/documents';
import { DocumentAttachment, DrugLicenseRecord } from '@/lib/types';
import {
  daysUntil,
  formatDate,
  formatFileSize,
  getLicenseStatus,
  readFileAsDataUrl,
} from '@/lib/utils';
import { validateDrugLicense } from '@/lib/validation/schemas';

const emptyLicenseForm = {
  licenseNumber: '',
  licenseType: 'Retail Drug Licence (Form 20)',
  holderName: '',
  issuingAuthority: '',
  issueDate: '',
  expiryDate: '',
  licensedPremises: '',
  notes: '',
};

function LicenseContent() {
  const toast = useToast();
  const {
    session,
    activePharmacy,
    activePharmacyId,
    can,
    isRealSuperAdmin,
    refreshWorkspace,
    logAction,
    dataRevision,
  } = useWorkspace();
  const canUpdate = can('license.update');
  const isSupa = session?.provider === 'supabase';

  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<DrugLicenseRecord[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DrugLicenseRecord | null>(null);
  const [form, setForm] = useState(emptyLicenseForm);
  const [document, setDocument] = useState<DocumentAttachment | null>(null);
  const [pendingDocFile, setPendingDocFile] = useState<File | null>(null);
  const [pendingDocPreviewUrl, setPendingDocPreviewUrl] = useState<string | null>(null);
  const [removeDocPending, setRemoveDocPending] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [viewerDoc, setViewerDoc] = useState<DocumentViewerTarget | null>(null);

  const [viewTarget, setViewTarget] = useState<DrugLicenseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DrugLicenseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    return () => {
      if (pendingDocPreviewUrl) URL.revokeObjectURL(pendingDocPreviewUrl);
    };
  }, [pendingDocPreviewUrl]);

  const clearPendingDoc = () => {
    setPendingDocFile(null);
    setPendingDocPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveDocPending(false);
    setDocError(null);
  };

  const closeViewer = () => {
    setViewerOpen(false);
    setViewerLoading(false);
    setViewerError(null);
    setViewerDoc(null);
  };

  const openSavedDocPreview = async (rec: DrugLicenseRecord) => {
    if (!isSupa) {
      if (!rec.document) return;
      setViewerError(null);
      setViewerLoading(false);
      setViewerDoc({
        title: `Licence document — ${rec.licenseNumber}`,
        subtitle: rec.licenseType,
        fileName: rec.document.name,
        mimeType: rec.document.mimeType,
        url: rec.document.dataUrl,
      });
      setViewerOpen(true);
      return;
    }
    if (!rec.documentPath) return;
    setViewerOpen(true);
    setViewerLoading(true);
    setViewerError(null);
    setViewerDoc(null);
    try {
      const res = await fetch('/api/admin/documents/signed-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'license', entityId: rec.id }),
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
        title: `Licence document — ${rec.licenseNumber}`,
        subtitle: rec.licenseType,
        fileName: body.fileName || getDocumentFilenameFromPath(rec.documentPath),
        mimeType: body.mimeType || 'application/octet-stream',
        url: body.signedUrl,
        downloadUrl: body.downloadUrl,
        expiresIn: body.expiresIn,
      });
    } catch (err) {
      setViewerError(err instanceof Error ? err.message : 'Unable to preview document.');
    } finally {
      setViewerLoading(false);
    }
  };

  const openPendingDocPreview = () => {
    if (isSupa) {
      if (pendingDocFile && pendingDocPreviewUrl) {
        setViewerError(null);
        setViewerLoading(false);
        setViewerDoc({
          title: `Unsaved preview — ${form.licenseNumber || 'Licence'}`,
          subtitle: 'Not yet uploaded',
          fileName: pendingDocFile.name,
          mimeType: pendingDocFile.type,
          url: pendingDocPreviewUrl,
        });
        setViewerOpen(true);
        return;
      }
      if (editing?.documentPath) {
        void openSavedDocPreview(editing);
      }
      return;
    }
    if (document) {
      setViewerError(null);
      setViewerLoading(false);
      setViewerDoc({
        title: `Licence document — ${form.licenseNumber || 'Licence'}`,
        fileName: document.name,
        mimeType: document.mimeType,
        url: document.dataUrl,
      });
      setViewerOpen(true);
    }
  };

  const load = useCallback(async () => {
    if (!activePharmacyId) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setRecords(await repositories.licenses.listByPharmacy(activePharmacyId));
    } finally {
      setLoading(false);
    }
  }, [activePharmacyId]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  const expectedPharmacyId = isRealSuperAdmin ? undefined : (activePharmacyId ?? undefined);

  const openAdd = () => {
    setEditing(null);
    setForm({
      ...emptyLicenseForm,
      licensedPremises: activePharmacy
        ? [activePharmacy.address, activePharmacy.city].filter(Boolean).join(', ')
        : '',
    });
    setDocument(null);
    clearPendingDoc();
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (rec: DrugLicenseRecord) => {
    setEditing(rec);
    setForm({
      licenseNumber: rec.licenseNumber,
      licenseType: rec.licenseType,
      holderName: rec.holderName ?? '',
      issuingAuthority: rec.issuingAuthority,
      issueDate: rec.issueDate,
      expiryDate: rec.expiryDate,
      licensedPremises: rec.licensedPremises ?? '',
      notes: rec.notes ?? '',
    });
    setDocument(rec.document ?? null);
    clearPendingDoc();
    setErrors({});
    setModalOpen(true);
  };

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!canUpdate) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDocError(null);

    if (isSupa) {
      const err = validatePrivateDocumentFile(file);
      if (err) {
        setDocError(err);
        toast.error('Unsupported file', err);
        return;
      }
      const blobUrl = URL.createObjectURL(file);
      setPendingDocPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setPendingDocFile(file);
      setRemoveDocPending(false);
      toast.info('Document selected', 'Save the licence to upload securely.');
      return;
    }

    const allowed = file.type.startsWith('image/') || file.type === 'application/pdf';
    if (!allowed) {
      toast.error('Unsupported file', 'Upload a PDF, PNG, or JPG licence document.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file, 1.4 * 1024 * 1024);
      setDocument({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataUrl,
        uploadedAt: new Date().toISOString(),
      });
      toast.info('Document attached', 'Save the licence to persist this document locally.');
    } catch (err) {
      toast.error('Upload failed', err instanceof Error ? err.message : 'Unable to read file.');
    }
  };

  const handleRemoveDoc = () => {
    if (isSupa) {
      if (pendingDocFile) {
        clearPendingDoc();
        return;
      }
      setRemoveDocPending(true);
      setDocError(null);
      return;
    }
    setDocument(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePharmacyId || !canUpdate) return;
    const parsed = validateDrugLicense(form);
    if (!parsed.success) {
      setErrors(parsed.errors);
      return;
    }

    setErrors({});
    setDocError(null);
    setSaving(true);

    const previousDocPath = editing?.documentPath ?? null;
    let newlyUploadedPath: string | null = null;

    try {
      let nextDocPath: string | null | undefined = undefined;
      if (isSupa) {
        if (pendingDocFile) {
          const targetPath = buildLicenseDocumentPath(activePharmacyId, pendingDocFile);
          const uploaded = await uploadPrivateDocument(targetPath, pendingDocFile);
          newlyUploadedPath = uploaded.path;
          nextDocPath = uploaded.path;
        } else if (removeDocPending) {
          nextDocPath = null;
        }
      }

      if (editing) {
        const updated = await repositories.licenses.update(
          editing.id,
          {
            ...parsed.data,
            ...(isSupa
              ? nextDocPath !== undefined
                ? { documentPath: nextDocPath }
                : {}
              : { document }),
          },
          expectedPharmacyId,
        );
        if (isSupa && previousDocPath && nextDocPath !== undefined && previousDocPath !== nextDocPath) {
          const cleanup = await deletePrivateDocument(previousDocPath);
          if (!cleanup.ok && cleanup.error) {
            console.warn('[license doc cleanup] old object not removed:', cleanup.error);
          }
        }
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'license.updated',
          module: 'license',
          entityType: 'drug_license',
          entityId: updated.id,
          summary: `Updated drug licence ${updated.licenseNumber} (${updated.licenseType}).`,
        });
        toast.success('Licence updated', updated.licenseNumber);
      } else {
        const created = await repositories.licenses.create(
          {
            pharmacyId: activePharmacyId,
            ...parsed.data,
            ...(isSupa
              ? nextDocPath !== undefined
                ? { documentPath: nextDocPath }
                : {}
              : { document }),
          },
          expectedPharmacyId,
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: 'license.created',
          module: 'license',
          entityType: 'drug_license',
          entityId: created.id,
          summary: `Added drug licence ${created.licenseNumber} (${created.licenseType}).`,
        });
        toast.success('Licence added', created.licenseNumber);
      }
      clearPendingDoc();
      setModalOpen(false);
      await load();
      await refreshWorkspace();
    } catch (err) {
      if (newlyUploadedPath) {
        await deletePrivateDocument(newlyUploadedPath);
      }
      const message = err instanceof Error ? err.message : 'Error';
      setDocError(message);
      toast.error('Save failed', message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !activePharmacyId || !canUpdate) return;
    setDeleting(true);
    try {
      await repositories.licenses.delete(deleteTarget.id, expectedPharmacyId);
      await logAction({
        pharmacyId: activePharmacyId,
        action: 'license.deleted',
        module: 'license',
        entityType: 'drug_license',
        entityId: deleteTarget.id,
        summary: `Removed drug licence ${deleteTarget.licenseNumber}.`,
      });
      toast.success('Licence removed', deleteTarget.licenseNumber);
      setDeleteTarget(null);
      await refreshWorkspace();
    } catch (err) {
      toast.error('Delete failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading || !activePharmacy) {
    return <LoadingState label="Loading drug licences..." />;
  }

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
        eyebrow={`Settings · Drug Licences (${records.length})`}
        title="Drug licences"
        desc={`Manage one or more drug licences (Form 20, 21, 20B, 21B, etc.) and supporting documents for ${activePharmacy.name}.`}
        action={
          canUpdate && (
            <Btn onClick={openAdd}>
              <Plus size={16} /> Add licence
            </Btn>
          )
        }
      />

      {records.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FileCheck2 size={24} />}
            title="No drug licences added yet"
            description="Add your retail or wholesale drug licence records and attach scanned documents."
            action={
              canUpdate ? (
                <Btn onClick={openAdd}>
                  <Plus size={16} /> Add licence
                </Btn>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {records.map((rec) => {
            const status = getLicenseStatus(rec.expiryDate);
            const days = daysUntil(rec.expiryDate);
            return (
              <Card key={rec.id} className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                        <FileCheck2 size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-base text-[#123b33]">{rec.licenseNumber}</b>
                          <Badge
                            dot
                            tone={
                              status === 'expired'
                                ? 'rose'
                                : status === 'expiring_soon'
                                  ? 'amber'
                                  : status === 'valid'
                                    ? 'green'
                                    : 'slate'
                            }
                          >
                            {status === 'expired'
                              ? 'Expired'
                              : status === 'expiring_soon'
                                ? 'Expiring soon'
                                : status === 'valid'
                                  ? 'Valid'
                                  : 'Pending'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{rec.licenseType}</p>
                      </div>
                    </div>
                    {canUpdate && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`View ${rec.licenseNumber}`}
                          onClick={() => setViewTarget(rec)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                        >
                          <Eye size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit ${rec.licenseNumber}`}
                          onClick={() => openEdit(rec)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${rec.licenseNumber}`}
                          onClick={() => setDeleteTarget(rec)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>

                  <dl className="mt-4 grid gap-2.5 rounded-xl bg-[#f7faf8] p-3.5 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-slate-400">Licence holder</dt>
                      <dd className="mt-0.5 font-semibold text-[#123b33]">
                        {rec.holderName || 'Not provided'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Issuing authority</dt>
                      <dd className="mt-0.5 font-semibold text-[#123b33]">
                        {rec.issuingAuthority || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Issue → Expiry</dt>
                      <dd className="mt-0.5 font-semibold text-[#123b33]">
                        {formatDate(rec.issueDate)} → {formatDate(rec.expiryDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Licensed premises</dt>
                      <dd className="mt-0.5 text-[#123b33]">
                        {rec.licensedPremises || 'Not provided'}
                      </dd>
                    </div>
                  </dl>

                  {(status === 'expired' || status === 'expiring_soon') && (
                    <div
                      className={`mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        status === 'expired'
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>
                        {status === 'expired'
                          ? `Expired ${days !== null ? `${Math.abs(days)} days ago` : ''}`
                          : `Expires in ${days} day${days === 1 ? '' : 's'}`}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf2f0] pt-3 text-xs">
                  {isSupa ? (
                    rec.documentPath ? (
                      <button
                        type="button"
                        onClick={() => void openSavedDocPreview(rec)}
                        className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline"
                      >
                        <FileText size={14} /> {getDocumentFilenameFromPath(rec.documentPath)}
                        <Eye size={13} /> Preview
                      </button>
                    ) : (
                      <span className="text-slate-400">No document uploaded</span>
                    )
                  ) : rec.document ? (
                    <button
                      type="button"
                      onClick={() => void openSavedDocPreview(rec)}
                      className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline"
                    >
                      <FileText size={14} /> {rec.document.name}
                      <Eye size={13} /> Preview
                    </button>
                  ) : (
                    <span className="text-slate-400">No document uploaded</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewTarget(rec)}
                    className="font-semibold text-slate-600 hover:text-brand-700"
                  >
                    View details →
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit licence: ${editing.licenseNumber}` : 'Add drug licence'}
        subtitle="Record licence metadata and optionally attach a PDF or image scan."
        maxWidth="max-w-xl"
        footer={
          <>
            <Btn secondary onClick={() => setModalOpen(false)}>
              Cancel
            </Btn>
            <Btn loading={saving} onClick={handleSave}>
              {editing ? 'Save licence' : 'Add licence'}
            </Btn>
          </>
        }
      >
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <Field label="Licence number" error={errors.licenseNumber} required>
            <Input
              value={form.licenseNumber}
              onChange={(e) => setForm((f) => ({ ...f, licenseNumber: e.target.value }))}
              placeholder="UP/PRY/2024/01842"
            />
          </Field>
          <Field label="Licence type" error={errors.licenseType} required>
            <Input
              value={form.licenseType}
              onChange={(e) => setForm((f) => ({ ...f, licenseType: e.target.value }))}
              placeholder="Form 20 / Form 21 / Form 20B"
            />
          </Field>
          <Field label="Issue date" error={errors.issueDate} required>
            <Input
              type="date"
              value={form.issueDate}
              onChange={(e) => setForm((f) => ({ ...f, issueDate: e.target.value }))}
            />
          </Field>
          <Field label="Expiry date" error={errors.expiryDate} required>
            <Input
              type="date"
              value={form.expiryDate}
              onChange={(e) => setForm((f) => ({ ...f, expiryDate: e.target.value }))}
            />
          </Field>
          <Field
            label="Licence holder name"
            error={errors.holderName}
            required
            className="sm:col-span-2"
          >
            <Input
              value={form.holderName}
              onChange={(e) => setForm((f) => ({ ...f, holderName: e.target.value }))}
              placeholder="Name of the licence holder"
            />
          </Field>
          <Field
            label="Issuing authority"
            error={errors.issuingAuthority}
            required
            className="sm:col-span-2"
          >
            <Input
              value={form.issuingAuthority}
              onChange={(e) => setForm((f) => ({ ...f, issuingAuthority: e.target.value }))}
              placeholder="Drug Licensing Authority, Uttar Pradesh"
            />
          </Field>
          <Field label="Licensed premises" className="sm:col-span-2">
            <Input
              value={form.licensedPremises}
              onChange={(e) => setForm((f) => ({ ...f, licensedPremises: e.target.value }))}
              placeholder="Shop address covered by this licence"
            />
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="min-h-[70px]"
            />
          </Field>
          {FEATURES.showDrugLicenseDocumentUpload && (
            <div className="space-y-2 rounded-xl border border-dashed border-[#c8d8d1] bg-[#f8fbf9] p-4 sm:col-span-2">
            {(() => {
              const hasSaved = isSupa
                ? Boolean(editing?.documentPath)
                : Boolean(document);
              const hasActiveDoc = isSupa
                ? !removeDocPending && (Boolean(pendingDocFile) || hasSaved)
                : Boolean(document);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs">
                    <b className="block text-[#123b33]">Licence document (private)</b>
                    <span className="text-slate-500">
                      {pendingDocFile
                        ? `${pendingDocFile.name} (${formatFileSize(pendingDocFile.size)}) · Save to upload.`
                        : removeDocPending
                          ? 'Saved document will be removed on save.'
                          : isSupa
                            ? editing?.documentPath
                              ? `${getDocumentFilenameFromPath(editing.documentPath)} · Private storage`
                              : 'PDF, PNG, or JPG up to 5 MB (private storage)'
                            : document
                              ? `${document.name} (${formatFileSize(document.sizeBytes)})`
                              : 'PDF, PNG, or JPG up to 1.4 MB'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {hasActiveDoc && (
                      <Btn size="sm" secondary onClick={openPendingDocPreview}>
                        <Eye size={13} /> Preview
                      </Btn>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#d5e0db] bg-white px-3 py-1.5 text-xs font-semibold text-[#123b33] hover:bg-[#f2f7f5]">
                      <Upload size={13} /> {hasActiveDoc ? 'Replace' : 'Upload'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,application/pdf"
                        className="hidden"
                        disabled={saving}
                        onChange={handleUpload}
                      />
                    </label>
                    {isSupa && (pendingDocFile || removeDocPending) && (
                      <Btn size="sm" secondary disabled={saving} onClick={clearPendingDoc}>
                        Cancel
                      </Btn>
                    )}
                    {hasActiveDoc && (
                      <button
                        type="button"
                        disabled={saving}
                        aria-label="Remove licence document"
                        onClick={handleRemoveDoc}
                        className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {docError && <p className="text-xs font-medium text-rose-600">{docError}</p>}
            </div>
          )}
        </form>
      </Modal>

      {/* View Licence Details & Document Modal */}
      <Modal
        open={Boolean(viewTarget)}
        onClose={() => setViewTarget(null)}
        title={viewTarget?.licenseNumber ?? 'Licence details'}
        subtitle={viewTarget?.licenseType}
        maxWidth="max-w-2xl"
      >
        {viewTarget && (
          <div className="space-y-4 text-xs">
            <dl className="grid gap-3 rounded-xl bg-[#f7faf8] p-4 sm:grid-cols-2">
              <div>
                <dt className="text-slate-400">Licence holder</dt>
                <dd className="mt-0.5 font-semibold text-[#123b33]">
                  {viewTarget.holderName || 'Not provided'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Issuing authority</dt>
                <dd className="mt-0.5 font-semibold text-[#123b33]">
                  {viewTarget.issuingAuthority}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Issue → Expiry</dt>
                <dd className="mt-0.5 font-semibold text-[#123b33]">
                  {formatDate(viewTarget.issueDate)} → {formatDate(viewTarget.expiryDate)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Licensed premises</dt>
                <dd className="mt-0.5 text-[#123b33]">
                  {viewTarget.licensedPremises || 'Not provided'}
                </dd>
              </div>
              {viewTarget.notes && (
                <div className="sm:col-span-2">
                  <dt className="text-slate-400">Notes</dt>
                  <dd className="mt-0.5 text-[#123b33]">{viewTarget.notes}</dd>
                </div>
              )}
            </dl>
            {isSupa ? (
              viewTarget.documentPath ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dce6e1] bg-[#f8fbf9] p-4">
                  <div className="flex items-center gap-2.5 text-[#123b33]">
                    <FileText size={18} className="text-brand-600" />
                    <div>
                      <div className="font-semibold">
                        {getDocumentFilenameFromPath(viewTarget.documentPath)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Stored in private Storage — internal record-keeping only.
                      </div>
                    </div>
                  </div>
                  <Btn size="sm" onClick={() => void openSavedDocPreview(viewTarget)}>
                    <Eye size={14} /> Preview document
                  </Btn>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#c8d8d1] p-8 text-center text-slate-400">
                  No document attached to this licence.
                </div>
              )
            ) : viewTarget.document ? (
              viewTarget.document.mimeType.startsWith('image/') ? (
                <img
                  src={viewTarget.document.dataUrl}
                  alt={viewTarget.document.name}
                  className="mx-auto max-h-[55vh] rounded-xl border border-[#e4ece8] object-contain"
                />
              ) : (
                <iframe
                  src={viewTarget.document.dataUrl}
                  title={viewTarget.document.name}
                  className="h-[55vh] w-full rounded-xl border border-[#e4ece8]"
                />
              )
            ) : (
              <div className="rounded-xl border border-dashed border-[#c8d8d1] p-8 text-center text-slate-400">
                No document attached to this licence.
              </div>
            )}
          </div>
        )}
      </Modal>

      <DocumentViewerModal
        open={viewerOpen}
        onClose={closeViewer}
        loading={viewerLoading}
        error={viewerError}
        document={viewerDoc}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete drug licence"
        confirmLabel="Delete licence"
        message={`Remove licence "${deleteTarget?.licenseNumber ?? ''}" from this pharmacy?`}
      />
    </>
  );
}

export default function LicensePage() {
  return (
    <PermissionGuard required={['license.view']}>
      <LicenseContent />
    </PermissionGuard>
  );
}
