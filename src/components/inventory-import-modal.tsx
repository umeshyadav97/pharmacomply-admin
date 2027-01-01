'use client';

import Link from 'next/link';
import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Globe,
  Save,
  Upload,
} from 'lucide-react';
import { useToast } from '@/components/toast-provider';
import { Badge, Btn, Input, Modal, Select } from '@/components/ui';
import { downloadInventoryCsvTemplate } from '@/lib/inventory-csv';
import {
  ALLOWED_IMPORT_EXTENSIONS,
  ColumnMappingEntry,
  ExistingMedicineLite,
  ImportRowStatus,
  ImportTargetField,
  MAX_IMPORT_FILE_BYTES,
  NormalizedImportData,
  SavedMappingProfile,
  TARGET_FIELD_OPTIONS,
  applyMappingProfile,
  buildErrorReportCsv,
  isSupportedImportFile,
  loadMappingProfiles,
  saveMappingProfile,
  validateMappedImportRows,
} from '@/lib/inventory-import';
import { PharmacyType } from '@/lib/types';

type WizardStep = 'upload' | 'map' | 'preview' | 'done';
type DuplicateStrategy = 'skip' | 'update' | 'create_separate';

interface CommitSummary {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  publishedCount: number;
  unpublishedCount: number;
  totalImported: number;
  failed: Array<{ rowNumber: number; name: string; reason: string }>;
}

export function InventoryImportModal({
  open,
  onClose,
  pharmacyId,
  pharmacyName,
  pharmacyType: fallbackPharmacyType,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  pharmacyId: string;
  pharmacyName: string;
  pharmacyType: PharmacyType;
  onImported: () => Promise<void> | void;
}) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<WizardStep>('upload');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [fileName, setFileName] = useState('');
  const [detectedFormat, setDetectedFormat] = useState('');
  const [serverPharmacyType, setServerPharmacyType] = useState<PharmacyType>(fallbackPharmacyType);
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([]);
  const [existingMedicines, setExistingMedicines] = useState<ExistingMedicineLite[]>([]);
  const [mappings, setMappings] = useState<ColumnMappingEntry[]>([]);
  const [truncated, setTruncated] = useState(false);

  const [savedProfiles, setSavedProfiles] = useState<SavedMappingProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [profileName, setProfileName] = useState('');

  const [rowOverrides, setRowOverrides] = useState<Record<number, Partial<NormalizedImportData>>>({});
  const [previewTab, setPreviewTab] = useState<'all' | ImportRowStatus>('all');
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateStrategy>('skip');
  const [publishChoice, setPublishChoice] = useState<'yes' | 'no' | null>(null);

  const [committing, setCommitting] = useState(false);
  const [summary, setSummary] = useState<CommitSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setDragging(false);
    setUploading(false);
    setUploadError(null);
    setFileName('');
    setDetectedFormat('');
    setServerPharmacyType(fallbackPharmacyType);
    setRawRows([]);
    setExistingMedicines([]);
    setMappings([]);
    setTruncated(false);
    setRowOverrides({});
    setPreviewTab('all');
    setDuplicateStrategy('skip');
    setPublishChoice(null);
    setSummary(null);
    setProfileName('');
    setSelectedProfileId('');
    setSavedProfiles(loadMappingProfiles(pharmacyId));
  }, [open, pharmacyId, fallbackPharmacyType]);

  const validation = useMemo(() => {
    if (rawRows.length === 0 || mappings.length === 0) return null;
    return validateMappedImportRows(
      rawRows,
      mappings,
      serverPharmacyType,
      existingMedicines,
      rowOverrides,
    );
  }, [rawRows, mappings, serverPharmacyType, existingMedicines, rowOverrides]);

  const filteredPreviewRows = useMemo(() => {
    if (!validation) return [];
    if (previewTab === 'all') return validation.rows;
    return validation.rows.filter((r) => r.status === previewTab);
  }, [validation, previewTab]);

  const handleFile = async (file: File) => {
    setUploadError(null);
    if (!isSupportedImportFile(file.name)) {
      const msg = file.name.toLowerCase().endsWith('.pdf')
        ? 'PDF import is not supported in this phase. Upload .xlsx, .xls, .csv, .txt, or .json.'
        : `Unsupported format. Allowed: ${ALLOWED_IMPORT_EXTENSIONS.join(', ')}.`;
      setUploadError(msg);
      return;
    }
    if (file.size === 0) {
      setUploadError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setUploadError('File exceeds the 5 MB upload limit.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('pharmacyId', pharmacyId);
      formData.append('file', file);

      const res = await fetch('/api/admin/inventory/import/parse', {
        method: 'POST',
        body: formData,
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        pharmacyType?: PharmacyType;
        fileName?: string;
        format?: string;
        rawRows?: Array<Record<string, string>>;
        detectedMappings?: ColumnMappingEntry[];
        existingMedicines?: ExistingMedicineLite[];
        truncated?: boolean;
      };
      if (!res.ok) {
        throw new Error(body.error || 'Unable to parse uploaded file.');
      }

      const nextMappings = body.detectedMappings ?? [];
      const chosenProfile = savedProfiles.find((p) => p.id === selectedProfileId);
      const finalMappings = chosenProfile
        ? applyMappingProfile(nextMappings, chosenProfile)
        : nextMappings;

      setServerPharmacyType(body.pharmacyType === 'hospital' ? 'hospital' : 'retail');
      setFileName(body.fileName ?? file.name);
      setDetectedFormat(body.format ?? '');
      setRawRows(body.rawRows ?? []);
      setMappings(finalMappings);
      setExistingMedicines(body.existingMedicines ?? []);
      setTruncated(Boolean(body.truncated));
      setRowOverrides({});
      setStep('map');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to parse file.');
    } finally {
      setUploading(false);
    }
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void handleFile(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const updateMapping = (sourceColumn: string, nextTarget: ImportTargetField) => {
    setMappings((prev) =>
      prev.map((m) =>
        m.sourceColumn === sourceColumn
          ? {
              ...m,
              targetField: nextTarget,
              confidence: nextTarget ? 'high' : 'unmapped',
            }
          : m,
      ),
    );
  };

  const handleSaveProfile = () => {
    const trimmed = profileName.trim();
    if (!trimmed) {
      toast.error('Enter profile name', 'Example: Marg ERP Export or Tally Stock Sheet.');
      return;
    }
    const updated = saveMappingProfile(pharmacyId, trimmed, mappings);
    setSavedProfiles(updated);
    setProfileName('');
    toast.success('Mapping profile saved', `"${trimmed}" can be reused on future imports.`);
  };

  const handleApplyProfile = (profileId: string) => {
    setSelectedProfileId(profileId);
    const profile = savedProfiles.find((p) => p.id === profileId);
    if (profile && mappings.length > 0) {
      setMappings((prev) => applyMappingProfile(prev, profile));
      toast.info('Profile applied', `Column mappings updated from "${profile.name}".`);
    }
  };

  const updateRowOverride = (rowNumber: number, field: keyof NormalizedImportData, rawValue: string) => {
    setRowOverrides((prev) => {
      const current = prev[rowNumber] ?? {};
      let parsedVal: string | number | undefined = rawValue;
      if (field === 'stock' || field === 'ptr' || field === 'ptc' || field === 'mrp') {
        parsedVal = rawValue.trim() === '' ? undefined : Number(rawValue);
      }
      return {
        ...prev,
        [rowNumber]: {
          ...current,
          [field]: parsedVal,
        },
      };
    });
  };

  const handleDownloadErrorReport = () => {
    if (!validation) return;
    const csv = buildErrorReportCsv(validation.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `import-issues-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const rowsReadyToCommit = useMemo(() => {
    if (!validation) return [];
    return validation.rows.filter(
      (r) => r.status === 'valid' || r.status === 'duplicate',
    );
  }, [validation]);

  const handleCommit = async () => {
    if (!validation || rowsReadyToCommit.length === 0 || publishChoice === null) return;
    setCommitting(true);
    try {
      const res = await fetch('/api/admin/inventory/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pharmacyId,
          fileName,
          duplicateStrategy,
          publishImportedMedicines: publishChoice === 'yes',
          rows: rowsReadyToCommit.map((r) => ({
            rowNumber: r.rowNumber,
            data: r.data,
          })),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as CommitSummary & { error?: string };
      if (!res.ok) {
        throw new Error(body.error || 'Import commit failed.');
      }
      const nextSummary: CommitSummary = {
        createdCount: body.createdCount ?? 0,
        updatedCount: body.updatedCount ?? 0,
        skippedCount: body.skippedCount ?? 0,
        publishedCount: body.publishedCount ?? 0,
        unpublishedCount: body.unpublishedCount ?? 0,
        totalImported: body.totalImported ?? (body.createdCount ?? 0) + (body.updatedCount ?? 0),
        failed: body.failed ?? [],
      };
      await onImported();

      if (nextSummary.failed.length === 0) {
        toast.success(
          'Import completed',
          `${nextSummary.publishedCount} published · ${nextSummary.unpublishedCount} unpublished · ${nextSummary.updatedCount} updated`,
        );
        onClose();
        return;
      }

      setSummary(nextSummary);
      setStep('done');
      toast.warning(
        'Import completed with errors',
        `${nextSummary.totalImported} imported · ${nextSummary.failed.length} failed`,
      );
    } catch (err) {
      toast.error('Import failed', err instanceof Error ? err.message : 'Unable to save imported rows.');
    } finally {
      setCommitting(false);
    }
  };

  const availableTargets = TARGET_FIELD_OPTIONS.filter(
    (opt) => !opt.hospitalOnly || serverPharmacyType === 'hospital',
  );

  const hasNameAndStockMapped =
    mappings.some((m) => m.targetField === 'name') &&
    mappings.some((m) => m.targetField === 'stock');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import Pharmacy Inventory"
      subtitle={`${pharmacyName} · Supports Excel (.xlsx, .xls), CSV, TXT (CSV/TSV), and JSON.`}
      maxWidth="max-w-5xl"
      footer={
        step === 'upload' ? (
          <>
            <Btn secondary onClick={downloadInventoryCsvTemplate}>
              <Download size={14} /> Download template
            </Btn>
            <Btn secondary onClick={onClose}>
              Cancel
            </Btn>
          </>
        ) : step === 'map' ? (
          <>
            <Btn secondary onClick={() => setStep('upload')}>
              <ArrowLeft size={14} /> Back
            </Btn>
            <Btn disabled={!hasNameAndStockMapped} onClick={() => setStep('preview')}>
              Preview & Validate <ArrowRight size={14} />
            </Btn>
          </>
        ) : step === 'preview' ? (
          <>
            <Btn secondary onClick={() => setStep('map')}>
              <ArrowLeft size={14} /> Edit Mapping
            </Btn>
            <Btn
              loading={committing}
              disabled={rowsReadyToCommit.length === 0 || publishChoice === null}
              onClick={() => void handleCommit()}
            >
              <CheckCircle2 size={15} /> Confirm Import ({rowsReadyToCommit.length})
            </Btn>
          </>
        ) : (
          <Btn onClick={onClose}>Done</Btn>
        )
      }
    >
      {/* Stepper indicator */}
      <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-[#eef3f1] pb-3 text-xs">
        {(['upload', 'map', 'preview', 'done'] as WizardStep[]).map((s, idx) => {
          const labels: Record<WizardStep, string> = {
            upload: '1. Upload',
            map: '2. Map Columns',
            preview: '3. Preview & Validate',
            done: '4. Import Summary',
          };
          const active = step === s;
          return (
            <span
              key={s}
              className={`rounded-full px-3 py-1 font-semibold ${
                active
                  ? 'bg-brand-600 text-white'
                  : idx < ['upload', 'map', 'preview', 'done'].indexOf(step)
                    ? 'bg-brand-50 text-brand-700'
                    : 'bg-slate-100 text-slate-400'
              }`}
            >
              {labels[s]}
            </span>
          );
        })}
        <Badge dot tone={serverPharmacyType === 'hospital' ? 'blue' : 'teal'} className="ml-auto">
          {serverPharmacyType === 'hospital' ? 'Hospital Pharmacy Rules' : 'Retail Pharmacy Rules'}
        </Badge>
      </div>

      {/* STEP 1: UPLOAD */}
      {step === 'upload' && (
        <div className="space-y-4">
          {savedProfiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-[#123b33]">Saved mapping profile:</span>
              <Select
                value={selectedProfileId}
                onChange={(e) => setSelectedProfileId(e.target.value)}
                className="!w-60 !py-1.5 text-xs"
              >
                <option value="">Auto-detect columns</option>
                {savedProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition ${
              dragging
                ? 'border-brand-500 bg-brand-50/70'
                : 'border-[#cfe0d8] bg-[#f9fbfa] hover:border-brand-400 hover:bg-brand-50/30'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.txt,.json"
              onChange={onFileInputChange}
              className="hidden"
            />
            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
              {uploading ? (
                <FileSpreadsheet size={24} className="animate-pulse" />
              ) : (
                <Upload size={24} />
              )}
            </div>
            <p className="mt-3 text-sm font-bold text-[#123b33]">
              {uploading ? 'Parsing and detecting columns...' : 'Drag & drop your inventory export here'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              or click to browse · Supported: <strong>.xlsx, .xls, .csv, .txt, .json</strong> (max 5 MB, up to 2,000 rows)
            </p>
            <p className="mt-2 text-[11px] text-slate-400">
              You’ll choose whether to publish newly imported medicines on the preview step. PDF files are not supported in this phase.
            </p>
          </div>

          {uploadError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: MAP COLUMNS */}
      {step === 'map' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] px-3.5 py-2.5 text-xs">
            <div>
              <b className="text-[#123b33]">{fileName}</b>
              <span className="ml-2 text-slate-500">
                {detectedFormat} · {rawRows.length} rows detected
                {truncated ? ' (capped at 2,000 rows)' : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {savedProfiles.length > 0 && (
                <Select
                  value={selectedProfileId}
                  onChange={(e) => handleApplyProfile(e.target.value)}
                  className="!w-44 !py-1 text-xs"
                >
                  <option value="">Apply saved profile...</option>
                  {savedProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              )}
              <Input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Profile name (e.g. Marg)"
                className="!w-40 !py-1 text-xs"
              />
              <Btn size="sm" secondary onClick={handleSaveProfile}>
                <Save size={13} /> Save profile
              </Btn>
            </div>
          </div>

          {!hasNameAndStockMapped && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Map at least <strong>Medicine name</strong> and <strong>Available quantity / stock</strong> before continuing.
            </div>
          )}

          <div className="max-h-[380px] overflow-auto rounded-xl border border-[#e4ece8]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#f7faf8] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Original file column</th>
                  <th className="px-4 py-2.5">Sample value</th>
                  <th className="px-4 py-2.5">PharmaComply field</th>
                  <th className="px-4 py-2.5">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {mappings.map((m) => (
                  <tr key={m.sourceColumn} className="hover:bg-[#fafcfb]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#123b33]">
                      {m.sourceColumn}
                    </td>
                    <td className="max-w-[200px] truncate px-4 py-2.5 text-slate-500">
                      {m.sampleValue || '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <Select
                        value={m.targetField}
                        onChange={(e) =>
                          updateMapping(m.sourceColumn, e.target.value as ImportTargetField)
                        }
                        className="!py-1.5 text-xs"
                      >
                        <option value="">Ignore column</option>
                        {availableTargets.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                            {opt.retailRequired && serverPharmacyType === 'retail'
                              ? ' *'
                              : opt.hospitalRequired && serverPharmacyType === 'hospital'
                                ? ' *'
                                : ''}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        tone={
                          m.confidence === 'high'
                            ? 'green'
                            : m.confidence === 'medium'
                              ? 'amber'
                              : m.confidence === 'low'
                                ? 'blue'
                                : 'slate'
                        }
                      >
                        {m.confidence}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STEP 3: PREVIEW & VALIDATE */}
      {step === 'preview' && validation && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[#e4ece8] bg-white p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Total rows</div>
              <div className="mt-0.5 text-lg font-bold text-[#123b33]">
                {validation.summary.total}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Valid</div>
              <div className="mt-0.5 text-lg font-bold text-emerald-800">
                {validation.summary.valid}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <div className="text-[10px] font-bold uppercase text-amber-700">Duplicates</div>
              <div className="mt-0.5 text-lg font-bold text-amber-800">
                {validation.summary.duplicate}
              </div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
              <div className="text-[10px] font-bold uppercase text-rose-700">Invalid</div>
              <div className="mt-0.5 text-lg font-bold text-rose-800">
                {validation.summary.invalid}
              </div>
            </div>
          </div>

          {Object.keys(validation.summary.missingByField).length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <span>
                <strong>Missing required fields:</strong>{' '}
                {Object.entries(validation.summary.missingByField)
                  .map(([k, count]) => `${k} (${count})`)
                  .join(', ')}
              </span>
              <Btn size="sm" secondary onClick={handleDownloadErrorReport}>
                <Download size={13} /> Download error report
              </Btn>
            </div>
          )}

          {/* Duplicate Strategy & Explicit Publication Choice */}
          <div className="grid gap-3 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] p-3.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-[#123b33]">
                Duplicate medicine handling
              </label>
              <Select
                value={duplicateStrategy}
                onChange={(e) => setDuplicateStrategy(e.target.value as DuplicateStrategy)}
                className="!py-1.5 text-xs"
              >
                <option value="skip">Skip duplicates (safest — never overwrites)</option>
                <option value="update">Update existing medicine records</option>
                <option value="create_separate">Import as separate records</option>
              </Select>
              <p className="text-[11px] text-slate-500">
                Existing medicines keep their current publication status when updated.
              </p>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-[11px] font-bold text-[#123b33]">
                Make imported medicines publicly visible? <span className="text-rose-500">*</span>
              </legend>
              <label
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                  publishChoice === 'yes'
                    ? 'border-emerald-400 bg-emerald-50 font-semibold text-emerald-900'
                    : 'border-[#dce6e1] bg-white text-slate-700 hover:border-brand-300'
                }`}
              >
                <input
                  type="radio"
                  name="import-publish-choice"
                  value="yes"
                  checked={publishChoice === 'yes'}
                  onChange={() => setPublishChoice('yes')}
                  className="accent-brand-600"
                />
                Yes, publish after import.
              </label>
              <label
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                  publishChoice === 'no'
                    ? 'border-amber-400 bg-amber-50 font-semibold text-amber-900'
                    : 'border-[#dce6e1] bg-white text-slate-700 hover:border-brand-300'
                }`}
              >
                <input
                  type="radio"
                  name="import-publish-choice"
                  value="no"
                  checked={publishChoice === 'no'}
                  onChange={() => setPublishChoice('no')}
                  className="accent-brand-600"
                />
                No, save as unpublished.
              </label>
              {publishChoice === null && (
                <p className="text-[11px] font-medium text-amber-700">
                  Select Yes or No to enable Confirm Import.
                </p>
              )}
            </fieldset>
          </div>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(['all', 'valid', 'duplicate', 'invalid'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPreviewTab(tab)}
                  className={`rounded-lg px-3 py-1.5 font-semibold capitalize transition ${
                    previewTab === tab
                      ? 'bg-[#123b33] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            {(validation.summary.invalid > 0 || validation.summary.duplicate > 0) && (
              <button
                type="button"
                onClick={handleDownloadErrorReport}
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
              >
                <Download size={13} /> Export issues CSV
              </button>
            )}
          </div>

          <div className="max-h-[340px] overflow-auto rounded-xl border border-[#e4ece8]">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="sticky top-0 bg-[#f7faf8] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Row</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Medicine / Qty</th>
                  {serverPharmacyType === 'hospital' && (
                    <>
                      <th className="px-3 py-2.5">Mfg / Brand / Generic</th>
                      <th className="px-3 py-2.5">PTR / PTC</th>
                    </>
                  )}
                  <th className="px-3 py-2.5">Issues / Quick Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {filteredPreviewRows.slice(0, 100).map((row) => (
                  <tr key={row.rowNumber} className="align-top hover:bg-[#fafcfb]">
                    <td className="px-3 py-2.5 font-mono text-slate-500">{row.rowNumber}</td>
                    <td className="px-3 py-2.5">
                      <Badge
                        tone={
                          row.status === 'valid'
                            ? 'green'
                            : row.status === 'duplicate'
                              ? 'amber'
                              : 'rose'
                        }
                      >
                        {row.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-[#123b33]">{row.data.name || '—'}</div>
                      <div className="text-[11px] text-slate-500">
                        {row.data.stock} {row.data.unit}
                        {row.data.batchNumber ? ` · Batch ${row.data.batchNumber}` : ''}
                      </div>
                    </td>
                    {serverPharmacyType === 'hospital' && (
                      <>
                        <td className="px-3 py-2.5 text-[11px] text-slate-600">
                          <div>Mfg: {row.data.manufacturer || '—'}</div>
                          <div>Brand: {row.data.brand || '—'}</div>
                          <div>Generic: {row.data.genericName || '—'}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                          <div>PTR: {row.data.ptr !== undefined ? `₹${row.data.ptr}` : '—'}</div>
                          <div>PTC: {row.data.ptc !== undefined ? `₹${row.data.ptc}` : '—'}</div>
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2.5">
                      {row.status === 'valid' && (
                        <span className="text-emerald-700">Ready to import</span>
                      )}
                      {row.status === 'duplicate' && (
                        <span className="text-amber-800">{row.duplicateReason}</span>
                      )}
                      {row.status === 'invalid' && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-rose-700">
                            {row.errors.join(' ')}
                          </div>
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            {row.missingFields.includes('Manufacturer') && (
                              <Input
                                placeholder="Manufacturer"
                                className="!py-1 text-[11px]"
                                defaultValue={row.data.manufacturer ?? ''}
                                onBlur={(e) =>
                                  updateRowOverride(row.rowNumber, 'manufacturer', e.target.value)
                                }
                              />
                            )}
                            {row.missingFields.includes('Brand') && (
                              <Input
                                placeholder="Brand"
                                className="!py-1 text-[11px]"
                                defaultValue={row.data.brand ?? ''}
                                onBlur={(e) =>
                                  updateRowOverride(row.rowNumber, 'brand', e.target.value)
                                }
                              />
                            )}
                            {row.missingFields.includes('Generic name') && (
                              <Input
                                placeholder="Generic"
                                className="!py-1 text-[11px]"
                                defaultValue={row.data.genericName}
                                onBlur={(e) =>
                                  updateRowOverride(row.rowNumber, 'genericName', e.target.value)
                                }
                              />
                            )}
                            {row.missingFields.includes('PTR') && (
                              <Input
                                type="number"
                                step="0.01"
                                min="0.01"
                                placeholder="PTR (₹)"
                                className="!py-1 text-[11px]"
                                defaultValue={row.data.ptr ?? ''}
                                onBlur={(e) =>
                                  updateRowOverride(row.rowNumber, 'ptr', e.target.value)
                                }
                              />
                            )}
                            {row.missingFields.includes('PTC') && (
                              <Input
                                type="number"
                                step="0.01"
                                min="0.01"
                                placeholder="PTC (₹)"
                                className="!py-1 text-[11px]"
                                defaultValue={row.data.ptc ?? ''}
                                onBlur={(e) =>
                                  updateRowOverride(row.rowNumber, 'ptc', e.target.value)
                                }
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredPreviewRows.length > 100 && (
            <p className="text-[11px] text-slate-400">
              Showing first 100 of {filteredPreviewRows.length} rows. All valid/selected duplicate rows will be submitted on Confirm Import.
            </p>
          )}
        </div>
      )}

      {/* STEP 4: IMPORT SUMMARY */}
      {step === 'done' && summary && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-brand-200 bg-brand-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase text-brand-700">Total imported</div>
              <div className="mt-1 text-2xl font-bold text-[#123b33]">{summary.totalImported}</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase text-emerald-700">
                Published
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-800">
                {summary.publishedCount}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase text-amber-700">
                Unpublished
              </div>
              <div className="mt-1 text-2xl font-bold text-amber-800">
                {summary.unpublishedCount}
              </div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase text-rose-700">Failed records</div>
              <div className="mt-1 text-2xl font-bold text-rose-800">{summary.failed.length}</div>
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Breakdown: <strong>{summary.createdCount}</strong> created ({summary.publishedCount}{' '}
            published, {summary.unpublishedCount} unpublished) ·{' '}
            <strong>{summary.updatedCount}</strong> existing updated (publication status preserved) ·{' '}
            <strong>{summary.skippedCount}</strong> skipped duplicates.
          </p>

          <div className="rounded-xl border border-[#e4ece8] bg-[#f8fbf9] p-4 text-xs leading-5 text-[#123b33]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <b className="flex items-center gap-1.5 text-sm">
                  <Globe size={15} className="text-brand-600" />
                  Manage publication anytime
                </b>
                <p className="mt-1 text-slate-600">
                  You can publish or unpublish individual or selected medicines anytime from
                  Medicine Management. Pharmacy-level stock publication (
                  <code>public.stock_publications</code>) was not changed by this import.
                </p>
              </div>
              <Link href="/admin/website" onClick={onClose}>
                <Btn size="sm" secondary>
                  Website Management
                </Btn>
              </Link>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
