'use client';

import { useEffect, useState } from 'react';
import {
  Download,
  FileText,
  Lock,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Btn, LoadingState, Modal } from '@/components/ui';

export interface DocumentViewerTarget {
  title: string;
  subtitle?: string;
  fileName: string;
  mimeType: string;
  /** Temporary signed URL or local blob/data URL */
  url: string;
  downloadUrl?: string;
  /** Seconds until a signed URL expires (undefined for unsaved local previews) */
  expiresIn?: number;
}

export function DocumentViewerModal({
  open,
  onClose,
  loading = false,
  error = null,
  document: doc,
}: {
  open: boolean;
  onClose: () => void;
  loading?: boolean;
  error?: string | null;
  document: DocumentViewerTarget | null;
}) {
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!open) {
      setZoom(1);
    }
  }, [open, doc?.url]);

  const isImage = Boolean(doc?.mimeType?.startsWith('image/'));
  const isPdf = Boolean(
    doc?.mimeType === 'application/pdf' || doc?.fileName?.toLowerCase().endsWith('.pdf'),
  );

  const handleDownload = () => {
    if (!doc) return;
    const href = doc.downloadUrl || doc.url;
    const link = document.createElement('a');
    link.href = href;
    link.download = doc.fileName || 'document';
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={doc?.title ?? 'Document preview'}
      subtitle={doc?.subtitle ?? doc?.fileName}
      maxWidth="max-w-4xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <Lock size={12} className="text-brand-600" />
            <span>
              {doc?.expiresIn
                ? `Private temporary link (expires in ${Math.round(doc.expiresIn / 60)} min) · Internal records only.`
                : 'Internal record-keeping preview only.'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {doc && !loading && !error && (
              <>
                <Btn
                  size="sm"
                  secondary
                  aria-label="Zoom out"
                  disabled={zoom <= 0.5}
                  onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
                >
                  <ZoomOut size={14} />
                </Btn>
                <span className="min-w-[46px] text-center text-xs font-semibold text-[#123b33]">
                  {Math.round(zoom * 100)}%
                </span>
                <Btn
                  size="sm"
                  secondary
                  aria-label="Zoom in"
                  disabled={zoom >= 2.5}
                  onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}
                >
                  <ZoomIn size={14} />
                </Btn>
                {zoom !== 1 && (
                  <Btn size="sm" secondary aria-label="Reset zoom" onClick={() => setZoom(1)}>
                    <RotateCcw size={13} />
                  </Btn>
                )}
                <Btn size="sm" secondary onClick={handleDownload}>
                  <Download size={14} /> Download
                </Btn>
              </>
            )}
            <Btn size="sm" onClick={onClose}>
              Close
            </Btn>
          </div>
        </div>
      }
    >
      {loading ? (
        <div className="py-12">
          <LoadingState label="Generating secure temporary preview..." />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-800">
          <FileText size={24} className="mx-auto mb-2 text-rose-500" />
          <p className="font-semibold">Unable to open document preview</p>
          <p className="mt-1">{error}</p>
        </div>
      ) : !doc ? (
        <p className="py-8 text-center text-xs text-slate-500">No document attached.</p>
      ) : (
        <div className="space-y-3">
          <div className="max-h-[65vh] overflow-auto rounded-xl border border-[#dce6e1] bg-[#f4f7f5] p-3">
            {isImage ? (
              <div className="flex min-h-[260px] items-center justify-center">
                <img
                  src={doc.url}
                  alt={doc.fileName}
                  style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: 'none' }}
                  className="h-auto rounded-lg bg-white object-contain shadow-sm transition-all"
                />
              </div>
            ) : isPdf ? (
              <div
                style={{ width: `${Math.round(zoom * 100)}%` }}
                className="mx-auto min-w-full transition-all"
              >
                <iframe
                  src={`${doc.url}#toolbar=1`}
                  title={doc.fileName}
                  className="h-[62vh] w-full rounded-lg border border-[#dce6e1] bg-white"
                />
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-slate-600">
                <FileText size={28} className="mx-auto mb-2 text-slate-400" />
                <p className="font-semibold text-[#123b33]">{doc.fileName}</p>
                <p className="mt-1">Use the Download button below to view this file.</p>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            Internal record-keeping only. PharmaComply does not perform automatic authenticity
            validation or regulatory verification of uploaded documents.
          </p>
        </div>
      )}
    </Modal>
  );
}
