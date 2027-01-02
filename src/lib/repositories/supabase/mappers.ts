import {
  DrugLicense,
  DrugLicenseRecord,
  Medicine,
  MedicineAvailability,
  Pharmacy,
  StockPublicationInfo,
  UserAccount,
  WebsiteSettings,
} from '@/lib/types';
import { getPharmacyImagePublicUrl } from '@/lib/supabase/storage';
import { computeAvailability, getLicenseStatus } from '@/lib/utils';

export function mapMedicineStatus(
  rawStatus?: string | null,
  stock = 0,
  threshold = 5,
): MedicineAvailability {
  const s = (rawStatus ?? '').trim().toLowerCase();
  if (s === 'available' || s === 'in_stock' || s === 'in stock') return 'in_stock';
  if (s === 'limited stock' || s === 'limited_stock' || s === 'low_stock' || s === 'low stock') {
    return 'low_stock';
  }
  if (s === 'out of stock' || s === 'out_of_stock' || s === 'unavailable') {
    return 'out_of_stock';
  }
  return computeAvailability(stock, threshold);
}

export function mapSettingsRowToWebsite(
  slug: string,
  row: Record<string, unknown> | null | undefined,
  pharmacyName: string,
): WebsiteSettings {
  const now = new Date().toISOString();
  if (!row) {
    return {
      publicUrlSlug: slug,
      publicBaseUrl: null,
      subdomain: null,
      customDomain: null,
      isPublished: false,
      visibility: 'private',
      showLicenseInfo: true,
      showLicenseBadge: false,
      showLicenseHolder: false,
      showLicenseAddress: false,
      showPharmacistInfo: true,
      showMedicineStock: true,
      showQuantities: false,
      showMedicineBrandName: false,
      showMedicineGenericName: false,
      showMedicineManufacturer: false,
      showLastStockUpdate: true,
      showStockPublicationInfo: true,
      showPtr: false,
      showPtc: false,
      showMrp: false,
      showPublicContact: true,
      showOpeningHours: true,
      showMapLink: false,
      qrHeadline: `Scan to check medicine availability at ${pharmacyName}`,
      updatedAt: now,
    };
  }

  const vis = row.visibility;
  // Read canonical new Website Management columns first. Only fall back to legacy
  // public-website columns (`show_stock_status`, `show_mrp_disclosure`) when the
  // corresponding new column is absent (null/undefined) — never overriding an
  // explicit boolean once the migration is applied.
  return {
    publicUrlSlug: slug,
    publicBaseUrl:
      typeof row.public_base_url === 'string' && row.public_base_url.trim()
        ? row.public_base_url.trim()
        : null,
    subdomain:
      typeof row.subdomain === 'string' && row.subdomain.trim()
        ? row.subdomain.trim()
        : null,
    customDomain:
      typeof row.custom_domain === 'string' && row.custom_domain.trim()
        ? row.custom_domain.trim()
        : null,
    isPublished: typeof row.is_published === 'boolean' ? row.is_published : false,
    visibility: vis === 'public' || vis === 'unlisted' || vis === 'private' ? vis : 'private',
    showLicenseInfo: typeof row.show_license_info === 'boolean' ? row.show_license_info : true,
    showLicenseBadge: typeof row.show_license_badge === 'boolean' ? row.show_license_badge : false,
    showLicenseHolder: typeof row.show_licence_holder === 'boolean' ? row.show_licence_holder : false,
    showLicenseAddress:
      typeof row.show_licence_address === 'boolean' ? row.show_licence_address : false,
    showPharmacistInfo:
      typeof row.show_pharmacist_info === 'boolean' ? row.show_pharmacist_info : true,
    showMedicineStock:
      typeof row.show_medicine_stock === 'boolean'
        ? row.show_medicine_stock
        : typeof row.show_stock_status === 'boolean'
          ? row.show_stock_status
          : true,
    showQuantities: typeof row.show_quantities === 'boolean' ? row.show_quantities : false,
    showMedicineBrandName:
      typeof row.show_medicine_brand_name === 'boolean' ? row.show_medicine_brand_name : false,
    showMedicineGenericName:
      typeof row.show_medicine_generic_name === 'boolean' ? row.show_medicine_generic_name : false,
    showMedicineManufacturer:
      typeof row.show_medicine_manufacturer === 'boolean'
        ? row.show_medicine_manufacturer
        : false,
    showLastStockUpdate:
      typeof row.show_last_stock_update === 'boolean' ? row.show_last_stock_update : true,
    showStockPublicationInfo:
      typeof row.show_stock_publication_info === 'boolean'
        ? row.show_stock_publication_info
        : true,
    showPtr: typeof row.show_ptr === 'boolean' ? row.show_ptr : false,
    showPtc: typeof row.show_ptc === 'boolean' ? row.show_ptc : false,
    showMrp:
      typeof row.show_mrp === 'boolean'
        ? row.show_mrp
        : typeof row.show_mrp_disclosure === 'boolean'
          ? row.show_mrp_disclosure
          : false,
    showPublicContact:
      typeof row.show_public_contact === 'boolean' ? row.show_public_contact : true,
    showOpeningHours:
      typeof row.show_opening_hours === 'boolean' ? row.show_opening_hours : true,
    showMapLink: typeof row.show_map_link === 'boolean' ? row.show_map_link : false,
    qrHeadline: typeof row.qr_headline === 'string' ? row.qr_headline : '',
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
  };
}

export function mapLicenseRow(row: Record<string, unknown>): DrugLicenseRecord {
  const now = new Date().toISOString();
  const expiryDate = String(row.expiry_date ?? row.valid_until ?? '');
  const rawVerified = String(row.verified_status ?? '').toLowerCase();
  const statusFromDate = getLicenseStatus(expiryDate || null);

  let verifiedStatus: DrugLicense['verifiedStatus'] = 'pending';
  if (statusFromDate === 'expired') verifiedStatus = 'expired';
  else if (statusFromDate === 'expiring_soon') verifiedStatus = 'expiring_soon';
  else if (rawVerified === 'verified' || row.is_verified === true) verifiedStatus = 'verified';

  return {
    id: String(row.id),
    pharmacyId: String(row.pharmacy_id),
    licenseNumber: String(row.licence_number ?? row.license_number ?? ''),
    licenseType: String(row.licence_type ?? row.license_type ?? 'Drug Licence'),
    holderName:
      typeof row.holder_name === 'string' && row.holder_name.trim()
        ? row.holder_name.trim()
        : undefined,
    issueDate: String(row.valid_from ?? row.issue_date ?? ''),
    expiryDate,
    issuingAuthority: String(row.issuing_authority ?? ''),
    licensedPremises:
      typeof row.premises_address === 'string'
        ? row.premises_address
        : typeof row.licensed_premises === 'string'
          ? row.licensed_premises
          : undefined,
    documentPath:
      typeof row.document_path === 'string' && row.document_path.trim()
        ? row.document_path.trim()
        : null,
    document: null,
    verifiedStatus,
    notes: typeof row.notes === 'string' ? row.notes : '',
    createdAt: typeof row.created_at === 'string' ? row.created_at : now,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
  };
}

export function mapPharmacyRow(
  row: Record<string, unknown>,
  options?: {
    settingsRow?: Record<string, unknown> | null;
    primaryLicense?: DrugLicenseRecord | null;
    stockPublication?: StockPublicationInfo | null;
    ownerId?: string | null;
  },
): Pharmacy {
  const now = new Date().toISOString();
  const slug = String(row.slug ?? '');
  const name = String(row.name ?? '');
  const rawStatus = typeof row.status === 'string' ? row.status.toLowerCase() : null;
  const isActive =
    rawStatus !== null
      ? rawStatus === 'active'
      : row.is_active !== false;

  const primaryLic = options?.primaryLicense;
  const fallbackExpiry = String(row.licence_expiry ?? row.license_expiry ?? '');
  const fallbackNumber = String(row.licence_number ?? row.license_number ?? '');

  const license: DrugLicense = primaryLic
    ? {
        licenseNumber: primaryLic.licenseNumber,
        licenseType: primaryLic.licenseType,
        holderName: primaryLic.holderName,
        issueDate: primaryLic.issueDate,
        expiryDate: primaryLic.expiryDate,
        issuingAuthority: primaryLic.issuingAuthority,
        licensedPremises: primaryLic.licensedPremises,
        document: primaryLic.document ?? null,
        verifiedStatus: primaryLic.verifiedStatus,
        notes: primaryLic.notes ?? '',
        updatedAt: primaryLic.updatedAt,
      }
    : {
        licenseNumber: fallbackNumber,
        licenseType: 'Drug Licence',
        issueDate: '',
        expiryDate: fallbackExpiry,
        issuingAuthority: '',
        licensedPremises:
          typeof row.licensed_premises === 'string' ? row.licensed_premises : undefined,
        document: null,
        verifiedStatus:
          getLicenseStatus(fallbackExpiry || null) === 'expired'
            ? 'expired'
            : getLicenseStatus(fallbackExpiry || null) === 'expiring_soon'
              ? 'expiring_soon'
              : 'pending',
        notes: '',
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
      };

  const pharmacyType =
    row.pharmacy_type === 'hospital' ? 'hospital' : 'retail';
  const logoPath =
    typeof row.logo_path === 'string' && row.logo_path.trim()
      ? row.logo_path.trim()
      : null;
  const storePhotoPath =
    typeof row.store_photo_path === 'string' && row.store_photo_path.trim()
      ? row.store_photo_path.trim()
      : null;

  return {
    id: String(row.id),
    name,
    slug,
    ownerId: options?.ownerId ?? null,
    pharmacyType,
    requiresHospitalPriceDisclosure: Boolean(row.requires_hospital_price_disclosure),
    licenseHolderName:
      typeof row.licence_holder_name === 'string' && row.licence_holder_name.trim()
        ? row.licence_holder_name.trim()
        : primaryLic?.holderName,
    googleMapsUrl:
      typeof row.map_url === 'string'
        ? row.map_url
        : typeof row.google_maps_url === 'string'
          ? row.google_maps_url
          : undefined,
    address: String(row.address ?? ''),
    city: String(row.city ?? ''),
    district: typeof row.district === 'string' ? row.district : undefined,
    state: String(row.state ?? ''),
    pinCode:
      typeof row.pincode === 'string'
        ? row.pincode
        : typeof row.pin_code === 'string'
          ? row.pin_code
          : undefined,
    latitude: row.latitude !== null && row.latitude !== undefined ? String(row.latitude) : undefined,
    longitude:
      row.longitude !== null && row.longitude !== undefined ? String(row.longitude) : undefined,
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    openingHours: String(row.opening_hours ?? ''),
    about: String(row.about ?? row.description ?? ''),
    logoPath,
    logoUrl: getPharmacyImagePublicUrl(logoPath),
    storePhotoPath,
    storePhotoUrl: getPharmacyImagePublicUrl(storePhotoPath),
    profileImage: null,
    isActive,
    onboardingStatus: isActive ? 'active' : 'suspended',
    license,
    website: mapSettingsRowToWebsite(slug, options?.settingsRow ?? null, name),
    stockPublication: options?.stockPublication ?? null,
    createdAt: typeof row.created_at === 'string' ? row.created_at : now,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
  };
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function mapMedicineRow(row: Record<string, unknown>): Medicine {
  const now = new Date().toISOString();
  const stock = Number(row.quantity ?? row.stock ?? 0);
  const lowStockThreshold = Number(row.minimum_stock ?? row.low_stock_threshold ?? 5);
  const rawPublic =
    row.is_published !== undefined ? row.is_published : row.is_public;
  return {
    id: String(row.id),
    pharmacyId: String(row.pharmacy_id),
    name: String(row.name ?? row.medicine_name ?? ''),
    genericName: String(row.generic_name ?? ''),
    category: String(row.category ?? 'General'),
    brand:
      typeof row.brand_name === 'string'
        ? row.brand_name
        : typeof row.brand === 'string'
          ? row.brand
          : undefined,
    batchNumber: typeof row.batch_number === 'string' ? row.batch_number : undefined,
    manufacturer: typeof row.manufacturer === 'string' ? row.manufacturer : undefined,
    stock: Number.isFinite(stock) ? stock : 0,
    unit: String(row.stock_unit ?? row.unit ?? 'Strips'),
    lowStockThreshold: Number.isFinite(lowStockThreshold) ? lowStockThreshold : 5,
    expiryDate: typeof row.expiry_date === 'string' ? row.expiry_date : undefined,
    strength: typeof row.strength === 'string' ? row.strength : undefined,
    dosageForm: typeof row.dosage_form === 'string' ? row.dosage_form : undefined,
    packSize: typeof row.pack_size === 'string' ? row.pack_size : undefined,
    ptr: parseOptionalNumber(row.ptr),
    ptc: parseOptionalNumber(row.ptc),
    mrp: parseOptionalNumber(row.mrp),
    isPublic: rawPublic !== false,
    status: mapMedicineStatus(
      typeof row.status === 'string' ? row.status : null,
      Number.isFinite(stock) ? stock : 0,
      Number.isFinite(lowStockThreshold) ? lowStockThreshold : 5,
    ),
    createdAt: typeof row.created_at === 'string' ? row.created_at : now,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
  };
}

export function mapProfileRowToUser(row: Record<string, unknown>): UserAccount {
  const now = new Date().toISOString();
  const roleId = row.role === 'super_admin' ? 'super_admin' : 'pharmacy_owner';
  return {
    id: String(row.id),
    fullName: String(row.full_name ?? 'User'),
    email: typeof row.email === 'string' ? row.email : '',
    roleId,
    pharmacyId: roleId === 'super_admin' ? null : (typeof row.pharmacy_id === 'string' ? row.pharmacy_id : null),
    status: 'active',
    jobTitle: roleId === 'super_admin' ? 'Platform Administrator' : 'Pharmacy Owner',
    createdAt: typeof row.created_at === 'string' ? row.created_at : now,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : now,
  };
}
