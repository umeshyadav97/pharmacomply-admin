import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import {
  ALLOWED_IMPORT_EXTENSIONS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  detectColumnMappings,
  getFileExtension,
  isSupportedImportFile,
  parseDelimitedText,
} from '@/lib/inventory-import';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess } from '@/lib/supabase/server';

const BLOCKED_JSON_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function sanitizeCellString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = String(value.getUTCFullYear()).padStart(4, '0');
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).trim();
}

function matrixToObjects(matrix: string[][]): {
  headers: string[];
  rawRows: Array<Record<string, string>>;
} {
  if (matrix.length === 0) return { headers: [], rawRows: [] };

  const seenHeaders = new Map<string, number>();
  const headers = matrix[0].map((raw, idx) => {
    const base = raw.replace(/^\uFEFF/, '').trim() || `Column ${idx + 1}`;
    const safeBase = BLOCKED_JSON_KEYS.has(base.toLowerCase()) ? `Column ${idx + 1}` : base;
    const count = seenHeaders.get(safeBase) ?? 0;
    seenHeaders.set(safeBase, count + 1);
    return count === 0 ? safeBase : `${safeBase} (${count + 1})`;
  });

  const dataLines = matrix.slice(1).slice(0, MAX_IMPORT_ROWS);
  const rawRows: Array<Record<string, string>> = [];
  for (const line of dataLines) {
    if (!line.some((c) => c.trim() !== '')) continue;
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = (line[i] ?? '').trim();
    }
    rawRows.push(obj);
  }
  return { headers, rawRows };
}

function parseJsonRecords(text: string): {
  headers: string[];
  rawRows: Array<Record<string, string>>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Malformed JSON file. Provide a valid array of medicine objects.');
  }

  let list: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    for (const candidateKey of ['items', 'medicines', 'data', 'rows', 'inventory', 'records']) {
      if (Array.isArray(obj[candidateKey])) {
        list = obj[candidateKey] as unknown[];
        break;
      }
    }
  }

  if (!list || list.length === 0) {
    throw new Error('JSON file must contain a non-empty array of medicine records.');
  }

  const bounded = list.slice(0, MAX_IMPORT_ROWS);
  const headerSet = new Set<string>();
  const rawRows: Array<Record<string, string>> = [];

  for (const item of bounded) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row: Record<string, string> = {};
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      const cleanKey = k.trim();
      if (!cleanKey || BLOCKED_JSON_KEYS.has(cleanKey.toLowerCase())) continue;
      headerSet.add(cleanKey);
      row[cleanKey] = sanitizeCellString(v);
    }
    if (Object.values(row).some((val) => val !== '')) {
      rawRows.push(row);
    }
  }

  return { headers: Array.from(headerSet), rawRows };
}

/**
 * Server-side file parser for the Flexible Pharmacy Inventory Import System.
 * Supports `.xlsx`, `.xls`, `.csv`, `.txt` (CSV or tab-delimited), and `.json`.
 * Never stores files, never logs uploaded contents, never modifies database records.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid multipart upload request.' }, { status: 400 });
  }

  const pharmacyId = String(formData.get('pharmacyId') ?? '').trim();
  if (!pharmacyId) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(pharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rate = checkRateLimit(`inventory-import-parse:${auth.user.id}`, 15, 5 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many import uploads. Please wait a moment before trying again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Select a valid file to upload.' }, { status: 400 });
  }

  const fileName = file.name?.trim() || 'upload';
  const ext = getFileExtension(fileName);
  if (ext === '.pdf') {
    return NextResponse.json(
      { error: 'PDF import is not supported in this phase. Upload .xlsx, .xls, .csv, .txt, or .json.' },
      { status: 400 },
    );
  }
  if (!isSupportedImportFile(fileName)) {
    return NextResponse.json(
      { error: `Unsupported file type. Allowed formats: ${ALLOWED_IMPORT_EXTENSIONS.join(', ')}.` },
      { status: 400 },
    );
  }
  if (file.size === 0) {
    return NextResponse.json({ error: 'Uploaded file is empty.' }, { status: 400 });
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    return NextResponse.json(
      { error: `File exceeds the ${Math.floor(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB size limit.` },
      { status: 413 },
    );
  }

  const [{ data: pharmacy, error: phErr }, { data: existingMeds }] = await Promise.all([
    auth.admin
      .from('pharmacies')
      .select('id, name, pharmacy_type')
      .eq('id', pharmacyId)
      .maybeSingle<{ id: string; name: string; pharmacy_type: 'retail' | 'hospital' }>(),
    auth.admin
      .from('medicines')
      .select('id, name, batch_number')
      .eq('pharmacy_id', pharmacyId),
  ]);

  if (phErr || !pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const pharmacyType: 'retail' | 'hospital' =
    pharmacy.pharmacy_type === 'hospital' ? 'hospital' : 'retail';

  let parsed: { headers: string[]; rawRows: Array<Record<string, string>> };
  let detectedFormat = ext.replace('.', '').toUpperCase();

  try {
    const buffer = await file.arrayBuffer();
    if (ext === '.xlsx' || ext === '.xls') {
      const workbook = XLSX.read(buffer, {
        type: 'array',
        cellDates: false,
        cellFormula: false,
        cellStyles: false,
      });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        return NextResponse.json({ error: 'Spreadsheet contains no worksheets.' }, { status: 400 });
      }
      const sheet = workbook.Sheets[firstSheetName];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        raw: true,
        blankrows: false,
      });
      const stringMatrix = matrix.map((row) =>
        (Array.isArray(row) ? row : []).map((cell) => sanitizeCellString(cell)),
      );
      parsed = matrixToObjects(stringMatrix);
    } else if (ext === '.json') {
      const text = new TextDecoder('utf-8').decode(buffer);
      parsed = parseJsonRecords(text);
    } else {
      const text = new TextDecoder('utf-8').decode(buffer);
      const { delimiter, matrix } = parseDelimitedText(text);
      detectedFormat = delimiter === '\t' ? 'TSV/TXT' : ext === '.txt' ? 'CSV/TXT' : 'CSV';
      parsed = matrixToObjects(matrix);
    }
  } catch (err) {
    const safeMsg =
      err instanceof Error && !err.message.includes('node_modules')
        ? err.message
        : 'Unable to parse uploaded file. Check that it is not corrupted or password-protected.';
    return NextResponse.json({ error: safeMsg }, { status: 400 });
  }

  if (parsed.headers.length === 0 || parsed.rawRows.length === 0) {
    return NextResponse.json(
      { error: 'No column headers or data rows found in the uploaded file.' },
      { status: 400 },
    );
  }

  const detectedMappings = detectColumnMappings(parsed.headers, parsed.rawRows, pharmacyType);

  return NextResponse.json({
    pharmacyId,
    pharmacyName: pharmacy.name,
    pharmacyType,
    fileName,
    format: detectedFormat,
    headers: parsed.headers,
    rawRows: parsed.rawRows,
    detectedMappings,
    existingMedicines: ((existingMeds ?? []) as Array<{ id: string; name: string; batch_number: string | null }>).map(
      (m) => ({
        id: m.id,
        name: m.name,
        batchNumber: m.batch_number,
      }),
    ),
    truncated: parsed.rawRows.length >= MAX_IMPORT_ROWS,
    maxRows: MAX_IMPORT_ROWS,
  });
}
