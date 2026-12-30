import { PharmacyType } from '@/lib/types';

export const ALLOWED_IMPORT_EXTENSIONS = ['.xlsx', '.xls', '.csv', '.txt', '.json'] as const;
export type SupportedImportExtension = (typeof ALLOWED_IMPORT_EXTENSIONS)[number];

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_ROWS = 2000;

export type ImportTargetField =
  | ''
  | 'name'
  | 'stock'
  | 'unit'
  | 'manufacturer'
  | 'brand'
  | 'genericName'
  | 'ptr'
  | 'ptc'
  | 'mrp'
  | 'batchNumber'
  | 'expiryDate'
  | 'category'
  | 'lowStockThreshold'
  | 'isPublic';

export type MappingConfidence = 'high' | 'medium' | 'low' | 'unmapped';

export interface ColumnMappingEntry {
  sourceColumn: string;
  targetField: ImportTargetField;
  confidence: MappingConfidence;
  sampleValue: string;
}

export interface TargetFieldOption {
  value: Exclude<ImportTargetField, ''>;
  label: string;
  retailRequired?: boolean;
  hospitalRequired?: boolean;
  hospitalOnly?: boolean;
}

export const TARGET_FIELD_OPTIONS: TargetFieldOption[] = [
  { value: 'name', label: 'Medicine name', retailRequired: true, hospitalRequired: true },
  { value: 'stock', label: 'Available quantity / stock', retailRequired: true, hospitalRequired: true },
  { value: 'unit', label: 'Stock unit' },
  { value: 'manufacturer', label: 'Manufacturer name', hospitalRequired: true },
  { value: 'brand', label: 'Brand name', hospitalRequired: true },
  { value: 'genericName', label: 'Generic name / Salt', hospitalRequired: true },
  { value: 'ptr', label: 'PTR (Price to Retailer)', hospitalRequired: true, hospitalOnly: true },
  { value: 'ptc', label: 'PTC (Price to Consumer)', hospitalRequired: true, hospitalOnly: true },
  { value: 'mrp', label: 'MRP (Maximum Retail Price)' },
  { value: 'expiryDate', label: 'Expiry date' },
  { value: 'batchNumber', label: 'Batch number' },
  { value: 'category', label: 'Medicine category' },
  { value: 'lowStockThreshold', label: 'Minimum stock (internal)' },
  { value: 'isPublic', label: 'Individual public visibility' },
];

const FIELD_ALIASES: Record<Exclude<ImportTargetField, ''>, { exact: string[]; partial: string[] }> = {
  name: {
    exact: [
      'medicine name', 'medicine', 'item', 'item name', 'product', 'product name',
      'drug name', 'drug', 'particulars', 'item desc', 'item description', 'name',
      'medicine_name', 'product_name', 'item_name', 'drug_name',
    ],
    partial: ['medicine', 'item name', 'product name', 'drug name'],
  },
  stock: {
    exact: [
      'stock', 'closing stock', 'quantity', 'qty', 'available qty', 'available quantity',
      'available stock', 'bal qty', 'balance qty', 'balance', 'closing qty', 'on hand',
      'current stock', 'cl qty', 'closing_stock', 'available_qty', 'stock_qty',
    ],
    partial: ['stock', 'qty', 'quantity'],
  },
  unit: {
    exact: ['unit', 'stock unit', 'uom', 'pack unit', 'packing', 'pack', 'stock_unit'],
    partial: ['uom', 'unit'],
  },
  manufacturer: {
    exact: [
      'manufacturer', 'manufacturer name', 'company', 'company name', 'mfg',
      'mfg name', 'mfr', 'mfr name', 'make', 'supplier mfg', 'manufacturer_name',
    ],
    partial: ['manufactur', 'company', 'mfg'],
  },
  brand: {
    exact: ['brand', 'brand name', 'trade name', 'brand_name'],
    partial: ['brand'],
  },
  genericName: {
    exact: [
      'generic', 'generic name', 'salt', 'salt name', 'composition', 'molecule',
      'formula', 'generic_name', 'salt_composition',
    ],
    partial: ['generic', 'salt', 'compos'],
  },
  ptr: {
    exact: [
      'ptr', 'purchase rate', 'trade price', 'p rate', 'p.rate', 'prate',
      'cost rate', 'buying price', 'wholesale rate', 'purchase price', 'purchase_rate',
      'trade_price', 'rate to retailer', 'price to retailer',
    ],
    partial: ['ptr', 'purchase rate', 'trade price'],
  },
  ptc: {
    exact: [
      'ptc', 'sale rate', 'selling price', 's rate', 's.rate', 'srate',
      'retail rate', 'sp', 'sale price', 'sale_rate', 'selling_price',
      'price to consumer', 'consumer price',
    ],
    partial: ['ptc', 'sale rate', 'selling price'],
  },
  mrp: {
    exact: ['mrp', 'm.r.p', 'm.r.p.', 'maximum retail price', 'max retail price', 'maximum_retail_price'],
    partial: ['mrp', 'retail price'],
  },
  expiryDate: {
    exact: [
      'expiry', 'expiry date', 'exp date', 'exp', 'exp dt', 'exp. date',
      'expiry_date', 'exp_date', 'valid till', 'valid until', 'use before',
    ],
    partial: ['expir', 'exp date', 'exp dt'],
  },
  batchNumber: {
    exact: [
      'batch', 'batch no', 'batch no.', 'batch number', 'batch_number',
      'batch_no', 'lot', 'lot no', 'lot number',
    ],
    partial: ['batch', 'lot no'],
  },
  category: {
    exact: ['category', 'group', 'item group', 'therapeutic class', 'class', 'schedule', 'type'],
    partial: ['categ', 'group'],
  },
  lowStockThreshold: {
    exact: [
      'minimum stock', 'min stock', 'low stock threshold', 'low_stock_threshold',
      'minimum_stock', 'reorder level', 'rol', 'min qty',
    ],
    partial: ['min stock', 'minimum stock', 'reorder'],
  },
  isPublic: {
    exact: ['is public', 'is_public', 'is_published', 'is published', 'public', 'published', 'visible'],
    partial: ['is_public', 'is_published'],
  },
};

export function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\w\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getFileExtension(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot === -1 ? '' : lower.slice(dot);
}

export function isSupportedImportFile(fileName: string): boolean {
  const ext = getFileExtension(fileName);
  return (ALLOWED_IMPORT_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * before writing CSV cells on exported error reports.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Automatically maps arbitrary billing-software headers to canonical PharmaComply fields
 * with explicit confidence scores. Each target field is auto-assigned at most once.
 */
export function detectColumnMappings(
  headers: string[],
  rawRows: Array<Record<string, string>>,
  pharmacyType: PharmacyType,
): ColumnMappingEntry[] {
  const usedTargets = new Set<Exclude<ImportTargetField, ''>>();
  const entries: ColumnMappingEntry[] = [];

  for (const sourceColumn of headers) {
    const norm = normalizeHeader(sourceColumn);
    const sample =
      rawRows.find((r) => (r[sourceColumn] ?? '').trim() !== '')?.[sourceColumn] ?? '';

    let matchedField: ImportTargetField = '';
    let confidence: MappingConfidence = 'unmapped';

    // Pass 1: exact normalized alias match (high confidence).
    for (const option of TARGET_FIELD_OPTIONS) {
      if (option.hospitalOnly && pharmacyType !== 'hospital') continue;
      if (usedTargets.has(option.value)) continue;
      const aliases = FIELD_ALIASES[option.value];
      if (aliases.exact.some((a) => normalizeHeader(a) === norm)) {
        matchedField = option.value;
        confidence = 'high';
        break;
      }
    }

    // Pass 2: strong substring match (medium confidence).
    if (!matchedField) {
      for (const option of TARGET_FIELD_OPTIONS) {
        if (option.hospitalOnly && pharmacyType !== 'hospital') continue;
        if (usedTargets.has(option.value)) continue;
        const aliases = FIELD_ALIASES[option.value];
        if (aliases.partial.some((a) => norm.includes(normalizeHeader(a)))) {
          matchedField = option.value;
          confidence = 'medium';
          break;
        }
      }
    }

    // Pass 3: loose token overlap (low confidence).
    if (!matchedField && norm.length >= 2) {
      const tokens = new Set(norm.split(' '));
      for (const option of TARGET_FIELD_OPTIONS) {
        if (option.hospitalOnly && pharmacyType !== 'hospital') continue;
        if (usedTargets.has(option.value)) continue;
        const aliases = FIELD_ALIASES[option.value];
        const overlaps = aliases.exact.some((a) =>
          normalizeHeader(a)
            .split(' ')
            .some((t) => t.length >= 3 && tokens.has(t)),
        );
        if (overlaps) {
          matchedField = option.value;
          confidence = 'low';
          break;
        }
      }
    }

    if (matchedField) {
      usedTargets.add(matchedField);
    }

    entries.push({
      sourceColumn,
      targetField: matchedField,
      confidence,
      sampleValue: sample.slice(0, 60),
    });
  }

  return entries;
}

/**
 * Parses common Indian billing export date formats into strict `YYYY-MM-DD`:
 * - ISO `YYYY-MM-DD` (or ISO timestamp)
 * - `DD/MM/YYYY` or `DD-MM-YYYY`
 * - `MM/YYYY` or `MM-YYYY` (normalized to last day of month)
 * - Excel serial date numbers (1900 epoch)
 * Returns `{ valid: false }` on malformed strings — never invents today's date.
 */
export function parseImportDate(raw: string): { valid: boolean; value?: string } {
  const s = raw.trim();
  if (!s) return { valid: true, value: undefined };

  // ISO YYYY-MM-DD or timestamp
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const dt = new Date(Number(y), Number(m) - 1, Number(d));
    if (
      dt.getFullYear() === Number(y) &&
      dt.getMonth() === Number(m) - 1 &&
      dt.getDate() === Number(d)
    ) {
      return { valid: true, value: `${y}-${m}-${d}` };
    }
    return { valid: false };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return {
        valid: true,
        value: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      };
    }
    return { valid: false };
  }

  // MM/YYYY or MM-YYYY
  const myMatch = /^(\d{1,2})[\/\-.](\d{4})$/.exec(s);
  if (myMatch) {
    const m = Number(myMatch[1]);
    const y = Number(myMatch[2]);
    if (m >= 1 && m <= 12 && y >= 2000 && y <= 2100) {
      const lastDay = new Date(y, m, 0).getDate();
      return {
        valid: true,
        value: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
      };
    }
    return { valid: false };
  }

  // Excel serial number (e.g., 46752)
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000 && serial < 90000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400000;
      const dt = new Date(utcMs);
      const y = String(dt.getUTCFullYear()).padStart(4, '0');
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return { valid: true, value: `${y}-${m}-${d}` };
    }
  }

  return { valid: false };
}

function parseMonetary(raw: string): { valid: boolean; value?: number } {
  const cleaned = raw.trim().replace(/[₹,\s]/g, '');
  if (!cleaned) return { valid: true, value: undefined };
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return { valid: false };
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return { valid: false };
  return { valid: true, value: Math.round(n * 100) / 100 };
}

function parseQuantity(raw: string): { valid: boolean; value?: number } {
  const cleaned = raw.trim().replace(/[,\s]/g, '');
  if (!cleaned) return { valid: false };
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return { valid: false };
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return { valid: false };
  return { valid: true, value: Math.floor(n) };
}

function parseBooleanFlag(raw: string): { valid: boolean; value?: boolean } {
  const s = raw.trim().toLowerCase();
  if (!s) return { valid: true, value: undefined };
  if (['true', 'yes', 'y', '1', 'public', 'published'].includes(s)) {
    return { valid: true, value: true };
  }
  if (['false', 'no', 'n', '0', 'private', 'hidden', 'unpublished'].includes(s)) {
    return { valid: true, value: false };
  }
  return { valid: false };
}

export interface NormalizedImportData {
  name: string;
  stock: number;
  unit: string;
  manufacturer?: string;
  brand?: string;
  genericName: string;
  ptr?: number;
  ptc?: number;
  mrp?: number;
  batchNumber?: string;
  expiryDate?: string;
  category: string;
  lowStockThreshold: number;
  isPublic?: boolean;
}

export type ImportRowStatus = 'valid' | 'duplicate' | 'invalid';

export interface ValidatedImportRow {
  rowNumber: number;
  status: ImportRowStatus;
  errors: string[];
  missingFields: string[];
  matchedMedicineId?: string;
  matchedMedicineName?: string;
  duplicateReason?: string;
  data: NormalizedImportData;
}

export interface ExistingMedicineLite {
  id: string;
  name: string;
  batchNumber?: string | null;
}

export function buildMedicineDuplicateKey(name: string, batchNumber?: string | null): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const b = (batchNumber ?? '').trim().toLowerCase();
  return `${n}::${b}`;
}

export interface ImportValidationResult {
  rows: ValidatedImportRow[];
  summary: {
    total: number;
    valid: number;
    duplicate: number;
    invalid: number;
    missingByField: Record<string, number>;
  };
}

export function validateMappedImportRows(
  rawRows: Array<Record<string, string>>,
  mappings: ColumnMappingEntry[],
  pharmacyType: PharmacyType,
  existingMedicines: ExistingMedicineLite[],
  rowOverrides?: Record<number, Partial<NormalizedImportData>>,
): ImportValidationResult {
  const fieldToColumn = new Map<Exclude<ImportTargetField, ''>, string>();
  for (const m of mappings) {
    if (m.targetField && !fieldToColumn.has(m.targetField)) {
      fieldToColumn.set(m.targetField, m.sourceColumn);
    }
  }

  const getRaw = (row: Record<string, string>, field: Exclude<ImportTargetField, ''>): string => {
    const col = fieldToColumn.get(field);
    if (!col) return '';
    return String(row[col] ?? '').trim();
  };

  const existingByNameBatch = new Map<string, ExistingMedicineLite>();
  const existingByNameOnly = new Map<string, ExistingMedicineLite>();
  for (const m of existingMedicines) {
    existingByNameBatch.set(buildMedicineDuplicateKey(m.name, m.batchNumber), m);
    const nameKey = m.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!existingByNameOnly.has(nameKey)) existingByNameOnly.set(nameKey, m);
  }

  const seenInFile = new Set<string>();
  const missingByField: Record<string, number> = {};
  const bumpMissing = (fieldLabel: string) => {
    missingByField[fieldLabel] = (missingByField[fieldLabel] ?? 0) + 1;
  };

  const rows: ValidatedImportRow[] = rawRows.map((raw, idx) => {
    const rowNumber = idx + 2; // +1 header, +1 1-based index
    const override = rowOverrides?.[rowNumber];
    const errors: string[] = [];
    const missingFields: string[] = [];

    const name = (override?.name ?? getRaw(raw, 'name')).trim();
    if (!name) {
      errors.push('Medicine name is required.');
      missingFields.push('Medicine name');
      bumpMissing('Medicine name');
    }

    let stock = 0;
    if (override?.stock !== undefined) {
      if (!Number.isFinite(override.stock) || override.stock < 0) {
        errors.push('Quantity must be a non-negative number.');
      } else {
        stock = Math.floor(override.stock);
      }
    } else {
      const stockRaw = getRaw(raw, 'stock');
      const parsedStock = parseQuantity(stockRaw);
      if (!stockRaw) {
        errors.push('Quantity / stock is required.');
        missingFields.push('Quantity');
        bumpMissing('Quantity');
      } else if (!parsedStock.valid || parsedStock.value === undefined) {
        errors.push(`Invalid quantity "${stockRaw}" (must be >= 0).`);
      } else {
        stock = parsedStock.value;
      }
    }

    const unit = (override?.unit ?? getRaw(raw, 'unit')).trim() || 'Units';
    const manufacturer = (override?.manufacturer ?? getRaw(raw, 'manufacturer')).trim() || undefined;
    const brand = (override?.brand ?? getRaw(raw, 'brand')).trim() || undefined;
    const genericName = (override?.genericName ?? getRaw(raw, 'genericName')).trim();
    const batchNumber = (override?.batchNumber ?? getRaw(raw, 'batchNumber')).trim() || undefined;
    const category = (override?.category ?? getRaw(raw, 'category')).trim() || 'General';

    let expiryDate: string | undefined;
    if (override?.expiryDate !== undefined) {
      const parsed = parseImportDate(override.expiryDate);
      if (!parsed.valid) errors.push('Expiry date must be valid (YYYY-MM-DD or DD/MM/YYYY).');
      else expiryDate = parsed.value;
    } else {
      const rawExp = getRaw(raw, 'expiryDate');
      if (rawExp) {
        const parsed = parseImportDate(rawExp);
        if (!parsed.valid) errors.push(`Invalid expiry date "${rawExp}".`);
        else expiryDate = parsed.value;
      }
    }

    let lowStockThreshold = 5;
    if (override?.lowStockThreshold !== undefined) {
      lowStockThreshold = Math.max(0, Math.floor(override.lowStockThreshold));
    } else {
      const rawMin = getRaw(raw, 'lowStockThreshold');
      if (rawMin) {
        const parsedMin = parseQuantity(rawMin);
        if (!parsedMin.valid || parsedMin.value === undefined) {
          errors.push(`Invalid minimum stock "${rawMin}".`);
        } else {
          lowStockThreshold = parsedMin.value;
        }
      }
    }

    let mrp: number | undefined;
    if (override?.mrp !== undefined) {
      if (!Number.isFinite(override.mrp) || override.mrp < 0) {
        errors.push('MRP must be 0 or greater.');
      } else {
        mrp = Math.round(override.mrp * 100) / 100;
      }
    } else {
      const rawMrp = getRaw(raw, 'mrp');
      if (rawMrp) {
        const parsedMrp = parseMonetary(rawMrp);
        if (!parsedMrp.valid) errors.push(`Invalid MRP "${rawMrp}".`);
        else mrp = parsedMrp.value;
      }
    }

    let ptr: number | undefined;
    let ptc: number | undefined;
    if (pharmacyType === 'hospital') {
      if (!manufacturer) {
        errors.push('Manufacturer is required for Hospital Pharmacy.');
        missingFields.push('Manufacturer');
        bumpMissing('Manufacturer');
      }
      if (!brand) {
        errors.push('Brand name is required for Hospital Pharmacy.');
        missingFields.push('Brand');
        bumpMissing('Brand');
      }
      if (!genericName) {
        errors.push('Generic name is required for Hospital Pharmacy.');
        missingFields.push('Generic name');
        bumpMissing('Generic name');
      }

      if (override?.ptr !== undefined) {
        if (!Number.isFinite(override.ptr) || override.ptr <= 0) {
          errors.push('PTR must be greater than 0.');
        } else {
          ptr = Math.round(override.ptr * 100) / 100;
        }
      } else {
        const rawPtr = getRaw(raw, 'ptr');
        const parsedPtr = parseMonetary(rawPtr);
        if (!rawPtr) {
          errors.push('PTR is required for Hospital Pharmacy.');
          missingFields.push('PTR');
          bumpMissing('PTR');
        } else if (!parsedPtr.valid || parsedPtr.value === undefined || parsedPtr.value <= 0) {
          errors.push(`Invalid PTR "${rawPtr}" (must be > 0).`);
        } else {
          ptr = parsedPtr.value;
        }
      }

      if (override?.ptc !== undefined) {
        if (!Number.isFinite(override.ptc) || override.ptc <= 0) {
          errors.push('PTC must be greater than 0.');
        } else {
          ptc = Math.round(override.ptc * 100) / 100;
        }
      } else {
        const rawPtc = getRaw(raw, 'ptc');
        const parsedPtc = parseMonetary(rawPtc);
        if (!rawPtc) {
          errors.push('PTC is required for Hospital Pharmacy.');
          missingFields.push('PTC');
          bumpMissing('PTC');
        } else if (!parsedPtc.valid || parsedPtc.value === undefined || parsedPtc.value <= 0) {
          errors.push(`Invalid PTC "${rawPtc}" (must be > 0).`);
        } else {
          ptc = parsedPtc.value;
        }
      }
    }

    const rawPublic = getRaw(raw, 'isPublic');
    let isPublic: boolean | undefined;
    if (override?.isPublic !== undefined) {
      isPublic = override.isPublic;
    } else if (rawPublic) {
      const parsedBool = parseBooleanFlag(rawPublic);
      if (!parsedBool.valid) errors.push(`Invalid visibility flag "${rawPublic}".`);
      else isPublic = parsedBool.value;
    }

    let status: ImportRowStatus = 'valid';
    let matchedMedicineId: string | undefined;
    let matchedMedicineName: string | undefined;
    let duplicateReason: string | undefined;

    if (errors.length > 0) {
      status = 'invalid';
    } else {
      const fullKey = buildMedicineDuplicateKey(name, batchNumber);
      const nameOnlyKey = name.trim().toLowerCase().replace(/\s+/g, ' ');
      const exactMatch = existingByNameBatch.get(fullKey);
      const nameMatch = !batchNumber ? existingByNameOnly.get(nameOnlyKey) : undefined;
      const match = exactMatch ?? nameMatch;

      if (match) {
        status = 'duplicate';
        matchedMedicineId = match.id;
        matchedMedicineName = match.name;
        duplicateReason = batchNumber
          ? `Matches existing medicine "${match.name}" (batch ${batchNumber}).`
          : `Matches existing medicine "${match.name}".`;
      } else if (seenInFile.has(fullKey)) {
        status = 'duplicate';
        duplicateReason = batchNumber
          ? `Duplicate row inside uploaded file (${name}, batch ${batchNumber}).`
          : `Duplicate medicine name inside uploaded file (${name}).`;
      } else {
        seenInFile.add(fullKey);
      }
    }

    return {
      rowNumber,
      status,
      errors,
      missingFields,
      matchedMedicineId,
      matchedMedicineName,
      duplicateReason,
      data: {
        name,
        stock,
        unit,
        manufacturer,
        brand,
        genericName,
        ...(pharmacyType === 'hospital' ? { ptr, ptc } : {}),
        mrp,
        batchNumber,
        expiryDate,
        category,
        lowStockThreshold,
        isPublic,
      },
    };
  });

  return {
    rows,
    summary: {
      total: rows.length,
      valid: rows.filter((r) => r.status === 'valid').length,
      duplicate: rows.filter((r) => r.status === 'duplicate').length,
      invalid: rows.filter((r) => r.status === 'invalid').length,
      missingByField,
    },
  };
}

/**
 * Generates a formula-injection-safe CSV error report for invalid/duplicate rows.
 */
export function buildErrorReportCsv(rows: ValidatedImportRow[]): string {
  const headers = [
    'row_number',
    'status',
    'medicine_name',
    'quantity',
    'manufacturer',
    'brand',
    'generic_name',
    'ptr',
    'ptc',
    'mrp',
    'batch_number',
    'expiry_date',
    'missing_fields',
    'issues',
  ];
  const problemRows = rows.filter((r) => r.status !== 'valid');
  const lines = problemRows.map((r) =>
    [
      r.rowNumber,
      r.status,
      r.data.name,
      r.data.stock,
      r.data.manufacturer ?? '',
      r.data.brand ?? '',
      r.data.genericName,
      r.data.ptr ?? '',
      r.data.ptc ?? '',
      r.data.mrp ?? '',
      r.data.batchNumber ?? '',
      r.data.expiryDate ?? '',
      r.missingFields.join('; '),
      [...r.errors, r.duplicateReason ?? ''].filter(Boolean).join('; '),
    ]
      .map(sanitizeCsvCell)
      .join(','),
  );
  return [headers.join(','), ...lines].join('\r\n');
}

/**
 * Browser-side reusable mapping profile storage (column-name mappings ONLY —
 * no sensitive data, no credentials, no file contents).
 */
export interface SavedMappingProfile {
  id: string;
  name: string;
  mappings: Record<string, ImportTargetField>;
  updatedAt: string;
}

const PROFILE_STORAGE_PREFIX = 'pharmacomply:import_profiles:';

export function loadMappingProfiles(pharmacyId: string): SavedMappingProfile[] {
  if (typeof window === 'undefined' || !pharmacyId) return [];
  try {
    const raw = window.localStorage.getItem(`${PROFILE_STORAGE_PREFIX}${pharmacyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedMappingProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveMappingProfile(
  pharmacyId: string,
  name: string,
  mappings: ColumnMappingEntry[],
): SavedMappingProfile[] {
  if (typeof window === 'undefined' || !pharmacyId) return [];
  const trimmed = name.trim();
  if (!trimmed) return loadMappingProfiles(pharmacyId);

  const mapObj: Record<string, ImportTargetField> = {};
  for (const m of mappings) {
    if (m.targetField) {
      mapObj[normalizeHeader(m.sourceColumn)] = m.targetField;
    }
  }

  const existing = loadMappingProfiles(pharmacyId);
  const now = new Date().toISOString();
  const idx = existing.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase());
  const nextProfile: SavedMappingProfile = {
    id: idx >= 0 ? existing[idx].id : `map-${Date.now()}`,
    name: trimmed,
    mappings: mapObj,
    updatedAt: now,
  };
  const updated =
    idx >= 0
      ? existing.map((p, i) => (i === idx ? nextProfile : p))
      : [nextProfile, ...existing].slice(0, 20);

  try {
    window.localStorage.setItem(`${PROFILE_STORAGE_PREFIX}${pharmacyId}`, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors cleanly.
  }
  return updated;
}

export function applyMappingProfile(
  entries: ColumnMappingEntry[],
  profile: SavedMappingProfile,
): ColumnMappingEntry[] {
  return entries.map((entry) => {
    const key = normalizeHeader(entry.sourceColumn);
    const savedTarget = profile.mappings[key];
    if (savedTarget !== undefined) {
      return { ...entry, targetField: savedTarget, confidence: 'high' };
    }
    return entry;
  });
}

/**
 * Parses CSV or tab-delimited text into a rectangular string matrix.
 */
export function parseDelimitedText(content: string): {
  delimiter: ',' | '\t';
  matrix: string[][];
} {
  const cleaned = content.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delimiter: ',' | '\t' = tabCount > commaCount ? '\t' : ',';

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
    } else if (ch === delimiter) {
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

  return {
    delimiter,
    matrix: rows.filter((r) => r.some((cell) => cell.trim() !== '')),
  };
}
