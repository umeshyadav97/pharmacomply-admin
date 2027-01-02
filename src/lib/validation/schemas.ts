export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; errors: Record<string, string> };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export function validateLoginInput(input: {
  email: string;
  password: string;
}): ValidationResult<{ email: string; password: string }> {
  const errors: Record<string, string> = {};
  const email = input.email.trim().toLowerCase();
  if (!email) errors.email = 'Email address is required.';
  else if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';

  if (!input.password) errors.password = 'Password is required.';
  else if (input.password.length < 6) errors.password = 'Password must be at least 6 characters.';

  if (Object.keys(errors).length) return { success: false, errors };
  return { success: true, data: { email, password: input.password } };
}

export interface SimpleMedicineFormInput {
  name: string;
  stock: number | string;
  unit: string;
  isPublic: boolean;
  manufacturer?: string;
  batchNumber?: string;
  expiryDate?: string;
  genericName?: string;
  brand?: string;
  category?: string;
  lowStockThreshold?: number | string;
}

export interface ValidatedSimpleMedicine {
  name: string;
  stock: number;
  unit: string;
  isPublic: boolean;
  manufacturer?: string;
  batchNumber?: string;
  expiryDate?: string;
  genericName: string;
  brand?: string;
  category: string;
  lowStockThreshold: number;
}

/**
 * Validates the simplified Add / Edit Medicine form:
 * ONLY medicine name, available stock (>= 0), and stock unit are required.
 * All traceability/catalogue fields stay strictly optional.
 */
export function validateSimpleMedicineInput(
  input: SimpleMedicineFormInput,
): ValidationResult<ValidatedSimpleMedicine> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Medicine name is required.';

  const stock = Number(input.stock);
  if (input.stock === '' || Number.isNaN(stock) || !Number.isFinite(stock) || stock < 0) {
    errors.stock = 'Enter a non-negative stock quantity (0 or more).';
  }

  if (!isNonEmptyString(input.unit)) errors.unit = 'Select a stock unit.';

  let expiryDate: string | undefined;
  if (input.expiryDate && input.expiryDate.trim()) {
    const trimmed = input.expiryDate.trim();
    if (!ISO_DATE_RE.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
      errors.expiryDate = 'Enter a valid date (YYYY-MM-DD).';
    } else {
      expiryDate = trimmed;
    }
  }

  let threshold = 5;
  if (input.lowStockThreshold !== undefined && input.lowStockThreshold !== '') {
    const parsedT = Number(input.lowStockThreshold);
    if (Number.isNaN(parsedT) || !Number.isFinite(parsedT) || parsedT < 0) {
      errors.lowStockThreshold = 'Threshold must be 0 or greater.';
    } else {
      threshold = Math.floor(parsedT);
    }
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      stock: Math.floor(stock),
      unit: input.unit.trim(),
      isPublic: Boolean(input.isPublic),
      manufacturer: input.manufacturer?.trim() || undefined,
      batchNumber: input.batchNumber?.trim() || undefined,
      expiryDate,
      genericName: input.genericName?.trim() || '',
      brand: input.brand?.trim() || undefined,
      category: input.category?.trim() || 'General',
      lowStockThreshold: threshold,
    },
  };
}

export interface MedicineFormInput extends SimpleMedicineFormInput {
  ptr?: number | string;
  ptc?: number | string;
}

export interface ValidatedMedicineForm extends ValidatedSimpleMedicine {
  ptr?: number;
  ptc?: number;
}

const MONETARY_RE = /^\d+(\.\d{1,2})?$/;

function parsePositiveMonetary(raw: number | string | undefined, label: string): {
  value?: number;
  error?: string;
} {
  const str = raw === undefined || raw === null ? '' : String(raw).trim();
  if (!str) return { error: `${label} is required for hospital pharmacies.` };
  if (!MONETARY_RE.test(str)) {
    return { error: `Enter a valid positive amount for ${label} (up to 2 decimal places).` };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    return { error: `${label} must be greater than 0.` };
  }
  return { value: Math.round(num * 100) / 100 };
}

/**
 * Validates Add / Edit Medicine form strictly according to the registered `pharmacy_type`:
 * - Retail: requires name, stock (>= 0), unit, and expiryDate. Ignores PTR/PTC.
 * - Hospital: additionally requires manufacturer, brand, genericName, PTR (> 0), and PTC (> 0).
 */
export function validateMedicineFormInput(
  input: MedicineFormInput,
  pharmacyType: 'retail' | 'hospital',
  options?: { skipExpiryRequired?: boolean },
): ValidationResult<ValidatedMedicineForm> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Medicine name is required.';

  const stock = Number(input.stock);
  if (input.stock === '' || Number.isNaN(stock) || !Number.isFinite(stock) || stock < 0) {
    errors.stock = 'Enter a non-negative stock quantity (0 or more).';
  }

  if (!isNonEmptyString(input.unit)) errors.unit = 'Select a stock unit.';

  const expiryRaw = input.expiryDate?.trim() ?? '';
  let expiryDate: string | undefined;
  if (!expiryRaw) {
    if (!options?.skipExpiryRequired) {
      errors.expiryDate = 'Expiry date is required.';
    }
  } else if (!ISO_DATE_RE.test(expiryRaw) || Number.isNaN(Date.parse(expiryRaw))) {
    errors.expiryDate = 'Enter a valid date (YYYY-MM-DD).';
  } else {
    expiryDate = expiryRaw;
  }

  let threshold = 5;
  if (input.lowStockThreshold !== undefined && input.lowStockThreshold !== '') {
    const parsedT = Number(input.lowStockThreshold);
    if (Number.isNaN(parsedT) || !Number.isFinite(parsedT) || parsedT < 0) {
      errors.lowStockThreshold = 'Minimum stock must be 0 or greater.';
    } else {
      threshold = Math.floor(parsedT);
    }
  }

  let ptr: number | undefined;
  let ptc: number | undefined;
  if (pharmacyType === 'hospital') {
    if (!isNonEmptyString(input.manufacturer)) {
      errors.manufacturer = 'Manufacturer name is required for hospital pharmacies.';
    }
    if (!isNonEmptyString(input.brand)) {
      errors.brand = 'Brand name is required for hospital pharmacies.';
    }
    if (!isNonEmptyString(input.genericName)) {
      errors.genericName = 'Generic name is required for hospital pharmacies.';
    }

    const ptrParsed = parsePositiveMonetary(input.ptr, 'PTR (Price to Retailer)');
    if (ptrParsed.error) errors.ptr = ptrParsed.error;
    else ptr = ptrParsed.value;

    const ptcParsed = parsePositiveMonetary(input.ptc, 'PTC (Price to Consumer)');
    if (ptcParsed.error) errors.ptc = ptcParsed.error;
    else ptc = ptcParsed.value;
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      stock: Math.floor(stock),
      unit: input.unit.trim(),
      isPublic: Boolean(input.isPublic),
      manufacturer: input.manufacturer?.trim() || undefined,
      batchNumber: input.batchNumber?.trim() || undefined,
      expiryDate,
      genericName: input.genericName?.trim() || '',
      brand: input.brand?.trim() || undefined,
      category: input.category?.trim() || 'General',
      lowStockThreshold: threshold,
      ...(pharmacyType === 'hospital' ? { ptr, ptc } : {}),
    },
  };
}

export interface MedicineEntryInput {
  name: string;
  manufacturer: string;
  batchNumber: string;
  quantity: number | string;
  unit: string;
  expiryDate: string;
  genericName?: string;
  brand?: string;
  category?: string;
  lowStockThreshold?: number | string;
  publicVisibility?: boolean;
}

export interface ValidatedMedicineEntry {
  name: string;
  manufacturer: string;
  batchNumber: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  genericName: string;
  brand?: string;
  category: string;
  lowStockThreshold: number;
  publicVisibility: boolean;
}

export function validateMedicineEntryInput(
  input: MedicineEntryInput,
): ValidationResult<ValidatedMedicineEntry> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Medicine name is required.';
  if (!isNonEmptyString(input.manufacturer)) {
    errors.manufacturer = 'Manufacturer is required for batch traceability.';
  }
  if (!isNonEmptyString(input.batchNumber)) errors.batchNumber = 'Batch number is required.';

  const quantity = Number(input.quantity);
  if (
    input.quantity === '' ||
    Number.isNaN(quantity) ||
    !Number.isFinite(quantity) ||
    quantity < 0
  ) {
    errors.quantity = 'Enter a valid available quantity (0 or greater).';
  }

  if (!isNonEmptyString(input.unit)) errors.unit = 'Stock unit is required.';

  const expiry = input.expiryDate?.trim() ?? '';
  if (!expiry) {
    errors.expiryDate = 'Expiry date is required for stock entry.';
  } else if (!ISO_DATE_RE.test(expiry) || Number.isNaN(Date.parse(expiry))) {
    errors.expiryDate = 'Enter a valid expiry date (YYYY-MM-DD).';
  }

  let threshold = 5;
  if (input.lowStockThreshold !== undefined && input.lowStockThreshold !== '') {
    const parsedT = Number(input.lowStockThreshold);
    if (Number.isNaN(parsedT) || !Number.isFinite(parsedT) || parsedT < 0) {
      errors.lowStockThreshold = 'Low-stock threshold must be 0 or greater.';
    } else {
      threshold = Math.floor(parsedT);
    }
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      manufacturer: input.manufacturer.trim(),
      batchNumber: input.batchNumber.trim(),
      quantity: Math.floor(quantity),
      unit: input.unit.trim(),
      expiryDate: expiry,
      genericName: input.genericName?.trim() || '',
      brand: input.brand?.trim() || undefined,
      category: input.category?.trim() || 'General',
      lowStockThreshold: threshold,
      publicVisibility: input.publicVisibility ?? true,
    },
  };
}

export interface MedicineCatalogueInput {
  name: string;
  manufacturer: string;
  genericName?: string;
  brand?: string;
  category?: string;
}

export function validateMedicineCatalogueInput(
  input: MedicineCatalogueInput,
): ValidationResult<{
  name: string;
  manufacturer: string;
  genericName: string;
  brand?: string;
  category: string;
}> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Medicine name is required.';
  if (!isNonEmptyString(input.manufacturer)) errors.manufacturer = 'Manufacturer is required.';
  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      manufacturer: input.manufacturer.trim(),
      genericName: input.genericName?.trim() || '',
      brand: input.brand?.trim() || undefined,
      category: input.category?.trim() || 'General',
    },
  };
}

export interface BatchInput {
  batchNumber: string;
  quantity: number | string;
  unit: string;
  expiryDate: string;
  lowStockThreshold?: number | string;
  publicVisibility: boolean;
}

export function validateBatchInput(input: BatchInput): ValidationResult<{
  batchNumber: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  lowStockThreshold: number;
  publicVisibility: boolean;
}> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.batchNumber)) errors.batchNumber = 'Batch number is required.';
  const quantity = Number(input.quantity);
  if (
    input.quantity === '' ||
    Number.isNaN(quantity) ||
    !Number.isFinite(quantity) ||
    quantity < 0
  ) {
    errors.quantity = 'Enter a valid quantity (0 or greater).';
  }
  if (!isNonEmptyString(input.unit)) errors.unit = 'Stock unit is required.';
  const expiry = input.expiryDate?.trim() ?? '';
  if (!expiry) errors.expiryDate = 'Expiry date is required.';
  else if (!ISO_DATE_RE.test(expiry) || Number.isNaN(Date.parse(expiry))) {
    errors.expiryDate = 'Use YYYY-MM-DD format.';
  }

  let threshold = 5;
  if (input.lowStockThreshold !== undefined && input.lowStockThreshold !== '') {
    const parsedT = Number(input.lowStockThreshold);
    if (Number.isNaN(parsedT) || !Number.isFinite(parsedT) || parsedT < 0) {
      errors.lowStockThreshold = 'Threshold must be 0 or greater.';
    } else {
      threshold = Math.floor(parsedT);
    }
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      batchNumber: input.batchNumber.trim(),
      quantity: Math.floor(quantity),
      unit: input.unit.trim(),
      expiryDate: expiry,
      lowStockThreshold: threshold,
      publicVisibility: Boolean(input.publicVisibility),
    },
  };
}

export interface MedicineInput {
  name: string;
  genericName?: string;
  category: string;
  brand?: string;
  manufacturer?: string;
  batchNumber?: string;
  stock: number | string;
  unit: string;
  lowStockThreshold: number | string;
  expiryDate?: string;
  price?: number | string;
  description?: string;
  isPublic: boolean;
}

export interface ValidatedMedicineData {
  name: string;
  genericName: string;
  category: string;
  brand?: string;
  manufacturer?: string;
  batchNumber?: string;
  stock: number;
  unit: string;
  lowStockThreshold: number;
  expiryDate?: string;
  price?: number;
  description?: string;
  isPublic: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateMedicineInput(input: MedicineInput): ValidationResult<ValidatedMedicineData> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Medicine name is required.';
  if (!isNonEmptyString(input.category)) errors.category = 'Category is required.';
  if (!isNonEmptyString(input.unit)) errors.unit = 'Unit is required.';

  const stock = Number(input.stock);
  if (input.stock === '' || Number.isNaN(stock) || !Number.isFinite(stock) || stock < 0) {
    errors.stock = 'Stock must be 0 or greater.';
  }

  const threshold = Number(input.lowStockThreshold);
  if (
    input.lowStockThreshold === '' ||
    Number.isNaN(threshold) ||
    !Number.isFinite(threshold) ||
    threshold < 0
  ) {
    errors.lowStockThreshold = 'Threshold must be 0 or greater.';
  }

  let expiryDate: string | undefined;
  if (input.expiryDate && input.expiryDate.trim()) {
    const trimmed = input.expiryDate.trim();
    if (!ISO_DATE_RE.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
      errors.expiryDate = 'Use YYYY-MM-DD format for expiry date.';
    } else {
      expiryDate = trimmed;
    }
  }

  let price: number | undefined;
  if (input.price !== undefined && input.price !== '') {
    const parsedPrice = Number(input.price);
    if (Number.isNaN(parsedPrice) || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      errors.price = 'MRP must be 0 or greater.';
    } else {
      price = Math.round(parsedPrice * 100) / 100;
    }
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      genericName: input.genericName?.trim() || '',
      category: input.category.trim(),
      brand: input.brand?.trim() || undefined,
      manufacturer: input.manufacturer?.trim() || undefined,
      batchNumber: input.batchNumber?.trim() || undefined,
      stock: Math.floor(stock),
      unit: input.unit.trim(),
      lowStockThreshold: Math.floor(threshold),
      expiryDate,
      price,
      description: input.description?.trim() || undefined,
      isPublic: Boolean(input.isPublic),
    },
  };
}

export interface PharmacyProfileInput {
  name: string;
  slug: string;
  address: string;
  city: string;
  district?: string;
  state: string;
  pinCode?: string;
  latitude?: string;
  longitude?: string;
  phone: string;
  email: string;
  openingHours: string;
  about: string;
}

export type WebsiteUrlType = 'path' | 'subdomain';

export const RESERVED_SUBDOMAINS = new Set(['admin', 'www', 'api', 'app']);

export function validatePharmacySlug(slug: string): string | null {
  const value = slug.trim();
  if (!value) return 'Public slug is required.';
  if (/[A-Z]/.test(value)) return 'Slug must use lowercase letters only (a-z).';
  if (/\s/.test(value)) return 'Slug cannot contain spaces.';
  if (/_/.test(value)) return 'Slug cannot contain underscores. Use hyphens (-) instead.';
  if (/[^a-z0-9-]/.test(value)) {
    return 'Slug can only contain lowercase letters (a-z), numbers (0-9), and hyphens (-).';
  }
  if (value.startsWith('-') || value.endsWith('-')) {
    return 'Slug cannot start or end with a hyphen.';
  }
  if (value.includes('--')) {
    return 'Slug cannot contain consecutive hyphens (--).';
  }
  if (!SLUG_RE.test(value)) {
    return 'Enter a valid slug (e.g. jha-medical or balaji-medical-01).';
  }
  return null;
}

export function validatePharmacySubdomain(subdomain: string): string | null {
  const value = subdomain.trim();
  if (!value) return 'Subdomain is required.';
  if (/[A-Z]/.test(value)) return 'Subdomain must use lowercase letters only (a-z).';
  if (/\s/.test(value)) return 'Subdomain cannot contain spaces.';
  if (/_/.test(value)) return 'Subdomain cannot contain underscores. Use hyphens (-) instead.';
  if (/[^a-z0-9-]/.test(value)) {
    return 'Subdomain can only contain lowercase letters (a-z), numbers (0-9), and hyphens (-).';
  }
  if (value.startsWith('-') || value.endsWith('-')) {
    return 'Subdomain cannot start or end with a hyphen.';
  }
  if (value.includes('--')) {
    return 'Subdomain cannot contain consecutive hyphens (--).';
  }
  if (!SLUG_RE.test(value)) {
    return 'Enter a valid subdomain (e.g. snmedical or balaji-01).';
  }
  if (RESERVED_SUBDOMAINS.has(value)) {
    return `"${value}" is a reserved subdomain and cannot be used.`;
  }
  return null;
}

export function validateWebsiteUrlSlug(
  value: string,
  urlType: WebsiteUrlType,
): string | null {
  return urlType === 'subdomain'
    ? validatePharmacySubdomain(value)
    : validatePharmacySlug(value);
}

export function validatePharmacyProfile(
  input: PharmacyProfileInput,
): ValidationResult<PharmacyProfileInput> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.name)) errors.name = 'Pharmacy name is required.';
  const slugError = validatePharmacySlug(input.slug);
  if (slugError) errors.slug = slugError;
  if (!isNonEmptyString(input.address)) errors.address = 'Address is required.';
  if (!isNonEmptyString(input.city)) errors.city = 'City is required.';
  if (!isNonEmptyString(input.state)) errors.state = 'State is required.';

  const pinCode = input.pinCode?.trim() || '';
  if (pinCode && !/^\d{6}$/.test(pinCode)) {
    errors.pinCode = 'PIN code must be 6 digits.';
  }

  const lat = input.latitude?.trim() || '';
  if (lat) {
    const n = Number(lat);
    if (Number.isNaN(n) || n < -90 || n > 90) {
      errors.latitude = 'Latitude must be between -90 and 90.';
    }
  }

  const lng = input.longitude?.trim() || '';
  if (lng) {
    const n = Number(lng);
    if (Number.isNaN(n) || n < -180 || n > 180) {
      errors.longitude = 'Longitude must be between -180 and 180.';
    }
  }

  if (!isNonEmptyString(input.phone) || !PHONE_RE.test(input.phone.trim())) {
    errors.phone = 'Enter a valid phone number.';
  }
  if (!isNonEmptyString(input.email) || !EMAIL_RE.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (!isNonEmptyString(input.openingHours)) errors.openingHours = 'Opening hours are required.';

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      name: input.name.trim(),
      slug: input.slug.trim().toLowerCase(),
      address: input.address.trim(),
      city: input.city.trim(),
      district: input.district?.trim() || undefined,
      state: input.state.trim(),
      pinCode: pinCode || undefined,
      latitude: lat || undefined,
      longitude: lng || undefined,
      phone: input.phone.trim(),
      email: input.email.trim(),
      openingHours: input.openingHours.trim(),
      about: input.about.trim(),
    },
  };
}

export interface DrugLicenseInput {
  licenseNumber: string;
  licenseType: string;
  holderName?: string;
  issueDate: string;
  expiryDate: string;
  issuingAuthority: string;
  licensedPremises?: string;
  notes?: string;
}

export function validateDrugLicense(input: DrugLicenseInput): ValidationResult<DrugLicenseInput> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.licenseNumber)) errors.licenseNumber = 'Licence number is required.';
  if (!isNonEmptyString(input.licenseType)) errors.licenseType = 'Licence type is required.';
  if (!isNonEmptyString(input.holderName)) {
    errors.holderName = 'Licence holder name is required.';
  }
  if (!isNonEmptyString(input.issueDate)) errors.issueDate = 'Issue date is required.';
  if (!isNonEmptyString(input.expiryDate)) errors.expiryDate = 'Expiry date is required.';
  if (input.issueDate && input.expiryDate && input.expiryDate < input.issueDate) {
    errors.expiryDate = 'Expiry date must be after the issue date.';
  }
  if (!isNonEmptyString(input.issuingAuthority)) {
    errors.issuingAuthority = 'Issuing authority is required.';
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      licenseNumber: input.licenseNumber.trim(),
      licenseType: input.licenseType.trim(),
      holderName: (input.holderName ?? '').trim(),
      issueDate: input.issueDate,
      expiryDate: input.expiryDate,
      issuingAuthority: input.issuingAuthority.trim(),
      licensedPremises: input.licensedPremises?.trim() || '',
      notes: input.notes?.trim() || '',
    },
  };
}

export interface PharmacistInput {
  fullName: string;
  registrationNumber: string;
  qualification: string;
  phone: string;
  email: string;
  registrationValidUntil: string;
  isPrimary: boolean;
}

export function validatePharmacistInput(
  input: PharmacistInput,
  options?: { allowMissingContactFields?: boolean },
): ValidationResult<PharmacistInput> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.fullName)) errors.fullName = 'Full name is required.';
  if (!isNonEmptyString(input.registrationNumber)) {
    errors.registrationNumber = 'Registration number is required.';
  }
  if (!isNonEmptyString(input.qualification)) errors.qualification = 'Qualification is required.';

  const relaxContact = Boolean(options?.allowMissingContactFields);
  const phoneTrimmed = input.phone?.trim() ?? '';
  if (!phoneTrimmed) {
    if (!relaxContact) errors.phone = 'Enter a valid phone number.';
  } else if (!PHONE_RE.test(phoneTrimmed)) {
    errors.phone = 'Enter a valid phone number.';
  }

  const emailTrimmed = input.email?.trim() ?? '';
  if (!emailTrimmed) {
    if (!relaxContact) errors.email = 'Enter a valid email address.';
  } else if (!EMAIL_RE.test(emailTrimmed)) {
    errors.email = 'Enter a valid email address.';
  }

  if (!isNonEmptyString(input.registrationValidUntil) && !relaxContact) {
    errors.registrationValidUntil = 'Registration validity date is required.';
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      fullName: input.fullName.trim(),
      registrationNumber: input.registrationNumber.trim(),
      qualification: input.qualification.trim(),
      phone: phoneTrimmed,
      email: emailTrimmed,
      registrationValidUntil: input.registrationValidUntil,
      isPrimary: Boolean(input.isPrimary),
    },
  };
}

export interface OwnerAccountInput {
  fullName: string;
  email: string;
  pharmacyId: string;
  phone?: string;
  password?: string;
}

export function validateOwnerAccountInput(
  input: OwnerAccountInput,
  requirePassword: boolean,
): ValidationResult<OwnerAccountInput> {
  const errors: Record<string, string> = {};
  if (!isNonEmptyString(input.fullName)) errors.fullName = 'Owner full name is required.';
  if (!isNonEmptyString(input.email) || !EMAIL_RE.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (!isNonEmptyString(input.pharmacyId)) errors.pharmacyId = 'Assign a pharmacy.';
  if (input.phone && input.phone.trim() && !PHONE_RE.test(input.phone.trim())) {
    errors.phone = 'Enter a valid phone number.';
  }
  if (requirePassword) {
    if (!input.password || input.password.length < 8) {
      errors.password = 'Initial password must be at least 8 characters.';
    }
  } else if (input.password && input.password.length > 0 && input.password.length < 8) {
    errors.password = 'New password must be at least 8 characters.';
  }

  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      pharmacyId: input.pharmacyId,
      phone: input.phone?.trim() || undefined,
      password: input.password || undefined,
    },
  };
}

export function validatePasswordChange(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): ValidationResult<{ currentPassword: string; newPassword: string }> {
  const errors: Record<string, string> = {};
  if (!input.currentPassword) errors.currentPassword = 'Enter your current password.';
  if (!input.newPassword || input.newPassword.length < 8) {
    errors.newPassword = 'New password must be at least 8 characters.';
  }
  if (input.confirmPassword !== input.newPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }
  if (Object.keys(errors).length) return { success: false, errors };
  return {
    success: true,
    data: {
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
    },
  };
}
