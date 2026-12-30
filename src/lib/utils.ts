import { Medicine, MedicineAvailability, MedicineBatch, MedicineWithBatches, Pharmacy } from '@/lib/types';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

export function computeAvailability(stock: number, lowStockThreshold: number): MedicineAvailability {
  if (stock <= 0) return 'out_of_stock';
  if (stock <= lowStockThreshold) return 'low_stock';
  return 'in_stock';
}

/**
 * Computes derived medicine rollup fields strictly from its separate stock batches.
 * Never merges distinct batches into one expiry record; each batch stays intact in `batches`.
 */
export function aggregateMedicineWithBatches(
  medicine: Medicine,
  medicineBatches: MedicineBatch[],
): MedicineWithBatches {
  const sortedBatches = [...medicineBatches].sort((a, b) => {
    const aTime = a.expiryDate ? Date.parse(a.expiryDate) : Number.MAX_SAFE_INTEGER;
    const bTime = b.expiryDate ? Date.parse(b.expiryDate) : Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });

  if (sortedBatches.length === 0) {
    return {
      ...medicine,
      batches: [],
      batchCount: 0,
      stock: medicine.stock ?? 0,
      status: computeAvailability(medicine.stock ?? 0, medicine.lowStockThreshold ?? 5),
    };
  }

  const totalStock = sortedBatches.reduce((sum, b) => sum + Math.max(0, b.quantity), 0);
  const threshold = Math.max(
    0,
    sortedBatches.reduce((min, b) => Math.min(min, b.lowStockThreshold), sortedBatches[0].lowStockThreshold),
  );
  const anyPublic = sortedBatches.some((b) => b.publicVisibility);
  const activeBatches = sortedBatches.filter((b) => b.quantity > 0 && b.expiryDate);
  const earliestExpiry = activeBatches[0]?.expiryDate ?? sortedBatches.find((b) => b.expiryDate)?.expiryDate;
  const latestUpdate = sortedBatches.reduce(
    (latest, b) => (Date.parse(b.updatedAt) > Date.parse(latest) ? b.updatedAt : latest),
    medicine.updatedAt,
  );

  return {
    ...medicine,
    stock: totalStock,
    unit: sortedBatches[0].unit || medicine.unit,
    lowStockThreshold: threshold,
    batchNumber:
      sortedBatches.length === 1
        ? sortedBatches[0].batchNumber
        : `${sortedBatches.length} batches`,
    expiryDate: earliestExpiry,
    isPublic: anyPublic,
    status: computeAvailability(totalStock, threshold),
    updatedAt: latestUpdate,
    batches: sortedBatches,
    batchCount: sortedBatches.length,
  };
}

export function formatAvailability(status: MedicineAvailability): string {
  switch (status) {
    case 'in_stock':
      return 'In stock';
    case 'low_stock':
      return 'Low stock';
    case 'out_of_stock':
      return 'Out of stock';
  }
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Parses a `YYYY-MM-DD` string strictly as a local calendar date (no UTC timezone shift).
 * Returns null if missing or invalid — never substitutes today's date.
 */
function parseDateLocal(dateString?: string | null): Date | null {
  if (!dateString) return null;
  const trimmed = dateString.trim();
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    const local = new Date(year, month - 1, day);
    if (
      local.getFullYear() === year &&
      local.getMonth() === month - 1 &&
      local.getDate() === day
    ) {
      return local;
    }
    return null;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Normalizes a saved DB date or timestamp to `YYYY-MM-DD` for HTML `<input type="date" />`.
 */
export function toDateInputValue(dateString?: string | null): string {
  if (!dateString) return '';
  const local = parseDateLocal(dateString);
  if (!local) return '';
  const y = String(local.getFullYear()).padStart(4, '0');
  const m = String(local.getMonth() + 1).padStart(2, '0');
  const d = String(local.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Formats a saved date strictly as `DD-MM-YYYY` without timezone shifts.
 */
export function formatDateDMY(dateString?: string | null): string {
  if (!dateString) return 'Not provided';
  const local = parseDateLocal(dateString);
  if (!local) return 'Not provided';
  const d = String(local.getDate()).padStart(2, '0');
  const m = String(local.getMonth() + 1).padStart(2, '0');
  const y = String(local.getFullYear()).padStart(4, '0');
  return `${d}-${m}-${y}`;
}

export function daysUntil(dateString?: string | null): number | null {
  const target = parseDateLocal(dateString);
  if (!target) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function getLicenseStatus(
  expiryDate?: string | null,
): 'expired' | 'expiring_soon' | 'valid' | 'unknown' {
  const days = daysUntil(expiryDate);
  if (days === null) return 'unknown';
  if (days < 0) return 'expired';
  if (days <= 60) return 'expiring_soon';
  return 'valid';
}

export function computeProfileCompleteness(pharmacy: Pharmacy): {
  percentage: number;
  missing: string[];
} {
  // Logo / profile image and map pin / Google Maps URL are strictly OPTIONAL
  // and must never reduce the profile completeness score.
  const checks: Array<[string, boolean]> = [
    ['Pharmacy name', Boolean(pharmacy.name.trim())],
    ['Street address', Boolean(pharmacy.address.trim())],
    ['City', Boolean(pharmacy.city.trim())],
    ['State', Boolean(pharmacy.state.trim())],
    ['PIN code', Boolean(pharmacy.pinCode?.trim())],
    ['Contact number', Boolean(pharmacy.phone.trim())],
    ['Email address', Boolean(pharmacy.email.trim())],
    ['Opening hours', Boolean(pharmacy.openingHours.trim())],
    ['Pharmacy description', Boolean(pharmacy.about.trim())],
  ];
  const complete = checks.filter(([, ok]) => ok).length;
  const missing = checks.filter(([, ok]) => !ok).map(([label]) => label);
  return {
    percentage: Math.round((complete / checks.length) * 100),
    missing,
  };
}

/**
 * Extracts latitude/longitude ONLY from Google Maps URLs that explicitly embed them.
 * Never invents coordinates for shortened links (e.g. maps.app.goo.gl/...).
 */
export function extractCoordinatesFromMapUrl(
  rawUrl: string,
): { lat: string; lng: string } | null {
  const input = rawUrl.trim();
  if (!input) return null;

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i,
  ];

  for (const re of patterns) {
    const match = input.match(re);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (
      !Number.isNaN(lat) &&
      !Number.isNaN(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat: lat.toFixed(6), lng: lng.toFixed(6) };
    }
  }

  return null;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Live input sanitizer for slug fields while typing:
 * - Lowercases automatically
 * - Converts spaces to hyphens
 * - Strips underscores & special characters
 * - Prevents leading hyphens and consecutive hyphens
 * - Allows a temporary trailing hyphen mid-typing (trimmed & validated on blur/submit)
 */
export function sanitizeSlugTyping(input: string): string {
  return input
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+/, '');
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'PC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function csvEscape(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on all CSV exports.
  const str = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportMedicinesCsv(medicines: Medicine[], pharmacySlug: string): void {
  const headers = [
    'ID',
    'Medicine Name',
    'Generic Name',
    'Category',
    'Manufacturer',
    'Batch Number',
    'Stock',
    'Unit',
    'Low Stock Threshold',
    'Status',
    'Publicly Visible',
    'Updated At',
  ];
  const rows = medicines.map((m) =>
    [
      m.id,
      m.name,
      m.genericName,
      m.category,
      m.manufacturer ?? '',
      m.batchNumber ?? '',
      m.stock,
      m.unit,
      m.lowStockThreshold,
      formatAvailability(m.status),
      m.isPublic ? 'Yes' : 'No',
      m.updatedAt,
    ]
      .map(csvEscape)
      .join(','),
  );
  const content = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${pharmacySlug || 'pharmacy'}-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function readFileAsDataUrl(file: File, maxSizeBytes = 1.5 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxSizeBytes) {
      reject(new Error(`File exceeds local demo limit (${formatFileSize(maxSizeBytes)}).`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file contents.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function diffObjects(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): { previousValue: Record<string, unknown>; newValue: Record<string, unknown> } | null {
  const previousValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  let changed = false;

  keys.forEach((key) => {
    if (key === 'updatedAt' || key === 'document' || key === 'profileImage') {
      const p = prev[key] as { name?: string } | null | undefined;
      const n = next[key] as { name?: string } | null | undefined;
      if (key !== 'updatedAt' && (p?.name ?? null) !== (n?.name ?? null)) {
        previousValue[key] = p?.name ?? null;
        newValue[key] = n?.name ?? null;
        changed = true;
      }
      return;
    }
    const pv = JSON.stringify(prev[key]);
    const nv = JSON.stringify(next[key]);
    if (pv !== nv) {
      previousValue[key] = prev[key] ?? null;
      newValue[key] = next[key] ?? null;
      changed = true;
    }
  });

  return changed ? { previousValue, newValue } : null;
}
