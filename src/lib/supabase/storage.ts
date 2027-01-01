import { createSupabase } from '@/lib/supabase';
import { getSupabasePublicConfig } from '@/lib/supabase/config';

export const PHARMACY_IMAGES_BUCKET = 'pharmacy-images';

/** Live bucket limit verified on `pharmacy-images`: 3,145,728 bytes (3 MB). */
export const MAX_PHARMACY_IMAGE_BYTES = 3 * 1024 * 1024;

export const ALLOWED_PHARMACY_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type PharmacyImageFolder = 'logo' | 'store' | 'pharmacists';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Deliberately excludes `license`: drug license documents must NEVER be stored in the public bucket.
const MANAGED_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(logo|store|pharmacists)\/[a-zA-Z0-9._-]+$/i;

export function validatePharmacyImageFile(file: File): string | null {
  if (!file) return 'Please select an image file.';
  if (file.size === 0) return 'Selected image file is empty.';
  if (
    !(ALLOWED_PHARMACY_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)
  ) {
    return 'Unsupported image format. Please choose a JPEG, PNG, or WebP file.';
  }
  if (file.size > MAX_PHARMACY_IMAGE_BYTES) {
    return 'Image exceeds the 3 MB maximum file size limit.';
  }
  return null;
}

/**
 * Resolves a stored `pharmacy-images` object path into its public URL.
 * Pure string helper so mappers can resolve URLs safely without instantiating a browser client.
 */
export function getPharmacyImagePublicUrl(
  storagePath?: string | null,
): string | null {
  const trimmed = typeof storagePath === 'string' ? storagePath.trim() : '';
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const config = getSupabasePublicConfig();
  if (!config?.url) return null;

  const cleanPath = trimmed.replace(/^\/+/, '');
  const encodedPath = cleanPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${config.url.replace(/\/+$/, '')}/storage/v1/object/public/${PHARMACY_IMAGES_BUCKET}/${encodedPath}`;
}

export function buildPharmacyImagePath(
  pharmacyId: string,
  folder: PharmacyImageFolder,
  file: File,
): string {
  if (!UUID_RE.test(pharmacyId)) {
    throw new Error('Invalid pharmacy ID for image storage path.');
  }
  const ext = MIME_TO_EXT[file.type];
  if (!ext) {
    throw new Error('Unsupported image format. Use JPEG, PNG, or WebP.');
  }
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${pharmacyId}/${folder}/${Date.now()}-${rand}.${ext}`;
}

/**
 * Uploads a validated pharmacy image using the authenticated Supabase browser client.
 * Never uses service-role credentials and strictly relies on Supabase Storage RLS policies.
 */
export async function uploadPharmacyImage(
  pharmacyId: string,
  folder: PharmacyImageFolder,
  file: File,
): Promise<{ path: string; publicUrl: string | null }> {
  const validationErr = validatePharmacyImageFile(file);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const path = buildPharmacyImagePath(pharmacyId, folder, file);
  const supabase = createSupabase();
  const { data, error } = await supabase.storage
    .from(PHARMACY_IMAGES_BUCKET)
    .upload(path, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error || !data?.path) {
    const rawMsg = error?.message || 'Unable to upload image.';
    if (/row-level security|policy|not authorized|permission/i.test(rawMsg)) {
      throw new Error(
        'You do not have permission to upload images for this pharmacy.',
      );
    }
    throw new Error(rawMsg);
  }

  return {
    path: data.path,
    publicUrl: getPharmacyImagePublicUrl(data.path),
  };
}

export function getCanonicalPharmacyImagePath(
  pharmacyId: string,
  kind: 'logo' | 'store',
): string {
  if (!UUID_RE.test(pharmacyId)) {
    throw new Error('Invalid pharmacy ID for image storage path.');
  }
  return kind === 'logo'
    ? `${pharmacyId}/logo/logo.webp`
    : `${pharmacyId}/store/store-photo.webp`;
}

/**
 * Converts a validated JPEG/PNG/WebP image file into WebP bytes client-side so
 * canonical `.webp` paths always store real WebP image content.
 * Falls back cleanly to the original file if browser canvas encoding is unavailable.
 */
async function encodeImageAsWebp(file: File): Promise<{ blob: Blob; contentType: string }> {
  if (file.type === 'image/webp' || typeof window === 'undefined' || typeof document === 'undefined') {
    return { blob: file, contentType: file.type };
  }
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode selected image.'));
        el.src = objectUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob: file, contentType: file.type };
      ctx.drawImage(img, 0, 0);
      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', 0.9),
      );
      if (webpBlob && webpBlob.size > 0 && webpBlob.size <= MAX_PHARMACY_IMAGE_BYTES) {
        return { blob: webpBlob, contentType: 'image/webp' };
      }
      return { blob: file, contentType: file.type };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return { blob: file, contentType: file.type };
  }
}

/**
 * Uploads Pharmacy Logo (`{pharmacy_uuid}/logo/logo.webp`) or Store Photograph
 * (`{pharmacy_uuid}/store/store-photo.webp`) using the authenticated Supabase browser client.
 */
export async function uploadCanonicalPharmacyImage(
  pharmacyId: string,
  kind: 'logo' | 'store',
  file: File,
): Promise<{ path: string; publicUrl: string | null }> {
  const validationErr = validatePharmacyImageFile(file);
  if (validationErr) throw new Error(validationErr);

  const path = getCanonicalPharmacyImagePath(pharmacyId, kind);
  const { blob, contentType } = await encodeImageAsWebp(file);

  const supabase = createSupabase();
  const { data, error } = await supabase.storage
    .from(PHARMACY_IMAGES_BUCKET)
    .upload(path, blob, {
      cacheControl: '3600',
      contentType,
      upsert: true,
    });

  if (error || !data?.path) {
    const rawMsg = error?.message || 'Unable to upload image.';
    if (/row-level security|policy|not authorized|permission/i.test(rawMsg)) {
      throw new Error('You do not have permission to upload images for this pharmacy.');
    }
    throw new Error(rawMsg);
  }

  const basePublicUrl = getPharmacyImagePublicUrl(data.path);
  return {
    path: data.path,
    publicUrl: basePublicUrl ? `${basePublicUrl}?v=${Date.now()}` : null,
  };
}

/**
 * Safely deletes a previously stored object from `pharmacy-images`.
 * Strictly validates the object path matches `{uuid}/{folder}/{filename}` before removal.
 */
export async function deletePharmacyImage(
  storagePath?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = typeof storagePath === 'string' ? storagePath.trim() : '';
  if (!trimmed || !MANAGED_PATH_RE.test(trimmed)) {
    return { ok: false, error: 'Skipped deleting invalid or unmanaged path.' };
  }

  const supabase = createSupabase();
  const { error } = await supabase.storage
    .from(PHARMACY_IMAGES_BUCKET)
    .remove([trimmed]);

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
