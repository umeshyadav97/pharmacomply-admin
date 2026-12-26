import { Medicine, PermissionKey } from '@/lib/types';
import { csvEscape, formatAvailability } from '@/lib/utils';

export const CSV_TEMPLATE_COLUMNS = [
  'medicine_name',
  'generic_name',
  'manufacturer',
  'brand',
  'batch_number',
  'category',
  'stock',
  'unit',
  'low_stock_threshold',
  'expiry_date',
  'is_public',
] as const;

export const REQUIRED_CSV_COLUMNS = ['medicine_name', 'stock'] as const;

export type CsvRowStatus = 'valid' | 'duplicate' | 'invalid';

export interface ParsedCsvRow {
  rowNumber: number;
  status: CsvRowStatus;
  errors: string[];
  data: {
    name: string;
    genericName: string;
    manufacturer?: string;
    brand?: string;
    batchNumber?: string;
    category: string;
    stock: number;
    unit: string;
    lowStockThreshold: number;
    expiryDate?: string;
    isPublic: boolean;
  };
  raw: Record<string, string>;
}

export interface CsvParseResult {
  headers: string[];
  missingRequiredColumns: string[];
  rows: ParsedCsvRow[];
  summary: {
    total: number;
    valid: number;
    duplicate: number;
    invalid: number;
  };
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * RFC-4180 compatible CSV line/document parser handling quoted values, commas inside quotes,
 * escaped double quotes (""), and CRLF / LF line breaks.
 */
export function parseCsvMatrix(content: string): string[][] {
  const cleaned = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function parseBooleanFlag(raw: string): { valid: boolean; value: boolean } {
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'true' || normalized === 'yes' || normalized === '1' || normalized === 'public') {
    return { valid: true, value: true };
  }
  if (normalized === 'false' || normalized === 'no' || normalized === '0' || normalized === 'hidden' || normalized === 'private') {
    return { valid: true, value: false };
  }
  return { valid: false, value: true };
}

function buildDuplicateKey(name: string, batchNumber?: string): string {
  return `${name.trim().toLowerCase()}::${(batchNumber ?? '').trim().toLowerCase()}`;
}

export function parseAndValidateInventoryCsv(
  content: string,
  existingMedicines: Medicine[],
  defaults: { defaultThreshold?: number; defaultUnit?: string } = {},
): CsvParseResult {
  const matrix = parseCsvMatrix(content);
  if (matrix.length === 0) {
    return {
      headers: [],
      missingRequiredColumns: [...REQUIRED_CSV_COLUMNS],
      rows: [],
      summary: { total: 0, valid: 0, duplicate: 0, invalid: 0 },
    };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const missingRequiredColumns = REQUIRED_CSV_COLUMNS.filter((col) => {
    if (col === 'stock') return !headers.includes('stock') && !headers.includes('quantity');
    return !headers.includes(col);
  });

  if (missingRequiredColumns.length > 0) {
    return {
      headers,
      missingRequiredColumns,
      rows: [],
      summary: { total: 0, valid: 0, duplicate: 0, invalid: 0 },
    };
  }

  const existingKeys = new Set(
    existingMedicines.map((m) => buildDuplicateKey(m.name, m.batchNumber)),
  );
  const seenInCsv = new Set<string>();
  const defaultThreshold = defaults.defaultThreshold ?? 5;
  const defaultUnit = defaults.defaultUnit ?? 'strips';

  const rows: ParsedCsvRow[] = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const line = matrix[i];
    const rowNumber = i + 1;
    const raw: Record<string, string> = {};
    headers.forEach((header, idx) => {
      raw[header] = (line[idx] ?? '').trim();
    });

    const errors: string[] = [];
    const name = raw.medicine_name ?? '';
    const genericName = raw.generic_name ?? '';
    const manufacturer = raw.manufacturer || undefined;
    const brand = raw.brand || undefined;
    const batchNumber = raw.batch_number || undefined;
    const category = raw.category || 'General';
    const unit = raw.unit || defaultUnit;

    if (!name) errors.push('Missing medicine_name.');

    const rawStock = raw.stock ?? raw.quantity ?? '';
    const stockNum = Number(rawStock);
    if (rawStock === '' || Number.isNaN(stockNum) || !Number.isFinite(stockNum) || stockNum < 0) {
      errors.push('Stock must be a number >= 0.');
    }

    const rawThreshold = raw.low_stock_threshold ?? '';
    let thresholdNum = defaultThreshold;
    if (rawThreshold !== '') {
      const parsedT = Number(rawThreshold);
      if (Number.isNaN(parsedT) || !Number.isFinite(parsedT) || parsedT < 0) {
        errors.push('Low-stock threshold must be >= 0.');
      } else {
        thresholdNum = Math.floor(parsedT);
      }
    }

    let expiryDate: string | undefined;
    const rawExpiry = raw.expiry_date ?? '';
    if (rawExpiry) {
      if (!ISO_DATE_RE.test(rawExpiry) || Number.isNaN(Date.parse(rawExpiry))) {
        errors.push('Expiry date must use YYYY-MM-DD format.');
      } else {
        expiryDate = rawExpiry;
      }
    }

    const boolCheck = parseBooleanFlag(raw.is_public ?? '');
    if (!boolCheck.valid) {
      errors.push('is_public must be true/false or yes/no.');
    }

    let status: CsvRowStatus = 'valid';
    if (errors.length > 0) {
      status = 'invalid';
    } else {
      const dupKey = buildDuplicateKey(name, batchNumber);
      if (existingKeys.has(dupKey)) {
        status = 'duplicate';
        errors.push(
          batchNumber
            ? `Matches existing record (${name}, batch ${batchNumber}).`
            : `Matches existing medicine name (${name}).`,
        );
      } else if (seenInCsv.has(dupKey)) {
        status = 'duplicate';
        errors.push(
          batchNumber
            ? `Duplicate row in CSV (${name}, batch ${batchNumber}).`
            : `Duplicate medicine name in CSV (${name}).`,
        );
      } else {
        seenInCsv.add(dupKey);
      }
    }

    rows.push({
      rowNumber,
      status,
      errors,
      raw,
      data: {
        name,
        genericName,
        manufacturer,
        brand,
        batchNumber,
        category,
        stock: Number.isFinite(stockNum) && stockNum >= 0 ? Math.floor(stockNum) : 0,
        unit,
        lowStockThreshold: thresholdNum,
        expiryDate,
        isPublic: boolCheck.value,
      },
    });
  }

  return {
    headers,
    missingRequiredColumns: [],
    rows,
    summary: {
      total: rows.length,
      valid: rows.filter((r) => r.status === 'valid').length,
      duplicate: rows.filter((r) => r.status === 'duplicate').length,
      invalid: rows.filter((r) => r.status === 'invalid').length,
    },
  };
}

function triggerCsvDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadInventoryCsvTemplate(): void {
  const sampleRows = [
    [
      'Dolo 650 mg',
      'Paracetamol',
      'Micro Labs',
      'Dolo',
      'DL650-26A',
      'Analgesic',
      '120',
      'strips',
      '20',
      '2028-04-30',
      'true',
    ],
    [
      'Crocin Advance',
      'Paracetamol',
      'Haleon',
      'Crocin',
      'CRC-26B2',
      'Analgesic',
      '15',
      'strips',
      '25',
      '2027-11-30',
      'true',
    ],
    [
      'Multivitamin Gold',
      'Multivitamins',
      'HealthKart',
      'HK Vitals',
      'MVG-26C1',
      'Supplement',
      '40',
      'bottles',
      '10',
      '2027-09-15',
      'false',
    ],
  ];
  const content = [
    CSV_TEMPLATE_COLUMNS.join(','),
    ...sampleRows.map((row) => row.map(csvEscape).join(',')),
  ].join('\r\n');
  triggerCsvDownload('pharmacomply-inventory-template.csv', content);
}

export function exportInventoryCsvWithPermission(
  medicines: Array<Medicine & { batches?: import('@/lib/types').MedicineBatch[] }>,
  pharmacySlug: string,
  scope: 'filtered' | 'all',
  permissions: PermissionKey[],
): void {
  if (!permissions.includes('inventory.export')) {
    throw new Error('Unauthorized: missing required permission "inventory.export".');
  }

  const headers = [
    'medicine_id',
    'batch_id',
    'medicine_name',
    'generic_name',
    'manufacturer',
    'brand',
    'batch_number',
    'category',
    'quantity',
    'unit',
    'low_stock_threshold',
    'expiry_date',
    'availability_status',
    'is_public',
    'updated_at',
  ];

  // Export one row per stock batch so different batches and expiry dates are never merged.
  const rows: string[] = [];
  for (const m of medicines) {
    if (m.batches && m.batches.length > 0) {
      for (const b of m.batches) {
        rows.push(
          [
            m.id,
            b.id,
            m.name,
            m.genericName,
            m.manufacturer ?? '',
            m.brand ?? '',
            b.batchNumber,
            m.category,
            b.quantity,
            b.unit,
            b.lowStockThreshold,
            b.expiryDate,
            formatAvailability(m.status),
            b.publicVisibility ? 'true' : 'false',
            b.updatedAt,
          ]
            .map(csvEscape)
            .join(','),
        );
      }
    } else {
      rows.push(
        [
          m.id,
          '',
          m.name,
          m.genericName,
          m.manufacturer ?? '',
          m.brand ?? '',
          m.batchNumber ?? '',
          m.category,
          m.stock,
          m.unit,
          m.lowStockThreshold,
          m.expiryDate ?? '',
          formatAvailability(m.status),
          m.isPublic ? 'true' : 'false',
          m.updatedAt,
        ]
          .map(csvEscape)
          .join(','),
      );
    }
  }

  const content = [headers.join(','), ...rows].join('\r\n');
  const suffix = scope === 'filtered' ? 'filtered' : 'all';
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerCsvDownload(`${pharmacySlug || 'pharmacy'}-inventory-${suffix}-${dateStamp}.csv`, content);
}
