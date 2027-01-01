import { createSupabase } from '@/lib/supabase';

export const PHARMACY_DOCUMENTS_BUCKET = 'pharmacy-documents';
export const MAX_PRIVATE_DOCUMENT_BYTES = 5 * 1024 * 1024; // 5 MB
export const SIGNED_DOCUMENT_TTL_SECONDS = 120; // 2-minute temporary access

export const ALLOWED_PRIVATE_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
] as const;

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

function makeUniqueFilename(file: File): string {
  const ext = MIME_TO_EXT[file.type];
  if (!ext) {
    throw new Error('Unsupported document format. Upload a PDF, PNG, or JPG file.');
  }
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${Date.now()}-${rand}.${ext}`;
}

export function validatePrivateDocumentFile(file: File): string | null {
  if (!file) return 'Please select a document file.';
  if (file.size === 0) return 'Selected file is empty.';
  if (
    !(ALLOWED_PRIVATE_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)
  ) {
    return 'Unsupported format. Please upload a PDF, PNG, or JPG document.';
  }
  if (file.size > MAX_PRIVATE_DOCUMENT_BYTES) {
    return 'Document exceeds the 5 MB maximum file size limit.';
  }
  return null;
}

export function buildLicenseDocumentPath(pharmacyId: string, file: File): string {
  if (!UUID_RE.test(pharmacyId)) {
    throw new Error('Invalid pharmacy ID for license document path.');
  }
  return `${pharmacyId}/license/${makeUniqueFilename(file)}`;
}

export function buildPharmacistCertificatePath(
  pharmacyId: string,
  pharmacistId: string,
  file: File,
): string {
  if (!UUID_RE.test(pharmacyId) || !UUID_RE.test(pharmacistId)) {
    throw new Error('Invalid pharmacy or pharmacist ID for certificate path.');
  }
  return `${pharmacyId}/pharmacists/${pharmacistId}/${makeUniqueFilename(file)}`;
}

export function isValidLicenseDocumentPath(path: string, pharmacyId: string): boolean {
  const prefix = `${pharmacyId}/license/`;
  if (!path.startsWith(prefix)) return false;
  const filename = path.slice(prefix.length);
  return (
    Boolean(filename) &&
    !filename.includes('/') &&
    !filename.includes('..') &&
    SAFE_FILENAME_RE.test(filename)
  );
}

export function isValidPharmacistCertificatePath(
  path: string,
  pharmacyId: string,
  pharmacistId: string,
): boolean {
  const prefix = `${pharmacyId}/pharmacists/${pharmacistId}/`;
  if (!path.startsWith(prefix)) return false;
  const filename = path.slice(prefix.length);
  return (
    Boolean(filename) &&
    !filename.includes('/') &&
    !filename.includes('..') &&
    SAFE_FILENAME_RE.test(filename)
  );
}

export function getDocumentFilenameFromPath(storagePath?: string | null): string {
  if (!storagePath) return 'Document';
  const parts = storagePath.split('/');
  return parts[parts.length - 1] || 'Document';
}

export function inferDocumentMimeType(pathOrName: string): string {
  const lower = pathOrName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

/**
 * Uploads a private document to `pharmacy-documents` using the authenticated Supabase browser client.
 * Never uses service-role credentials and never exposes permanent public URLs.
 */
export async function uploadPrivateDocument(
  path: string,
  file: File,
): Promise<{ path: string }> {
  const validationErr = validatePrivateDocumentFile(file);
  if (validationErr) throw new Error(validationErr);

  const supabase = createSupabase();
  const { data, error } = await supabase.storage
    .from(PHARMACY_DOCUMENTS_BUCKET)
    .upload(path, file, {
      cacheControl: '0',
      contentType: file.type,
      upsert: false,
    });

  if (error || !data?.path) {
    const rawMsg = error?.message || 'Unable to upload private document.';
    if (/bucket not found/i.test(rawMsg)) {
      throw new Error(
        'Private bucket "pharmacy-documents" is not created yet. Run the migration in Supabase SQL Editor first.',
      );
    }
    if (/row-level security|policy|not authorized|permission/i.test(rawMsg)) {
      throw new Error(
        'You do not have permission to upload documents for this pharmacy.',
      );
    }
    throw new Error(rawMsg);
  }

  return { path: data.path };
}

/**
 * Safely deletes a document from the private `pharmacy-documents` bucket.
 */
export async function deletePrivateDocument(
  storagePath?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = typeof storagePath === 'string' ? storagePath.trim() : '';
  if (!trimmed || trimmed.includes('..') || !trimmed.includes('/')) {
    return { ok: false, error: 'Skipped deleting invalid document path.' };
  }

  const supabase = createSupabase();
  const { error } = await supabase.storage
    .from(PHARMACY_DOCUMENTS_BUCKET)
    .remove([trimmed]);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
