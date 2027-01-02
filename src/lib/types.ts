export type PermissionKey =
  | 'dashboard.view'
  | 'inventory.view'
  | 'inventory.create'
  | 'inventory.update'
  | 'inventory.delete'
  | 'inventory.import'
  | 'inventory.export'
  | 'profile.view'
  | 'profile.update'
  | 'license.view'
  | 'license.update'
  | 'pharmacists.view'
  | 'pharmacists.manage'
  | 'users.view'
  | 'users.manage'
  | 'roles.view'
  | 'roles.manage'
  | 'website.view'
  | 'website.manage'
  | 'audit.view'
  | 'settings.manage';

export type SystemRoleId = 'super_admin' | 'pharmacy_owner';

export interface Role {
  id: SystemRoleId;
  name: string;
  slug: SystemRoleId;
  description: string;
  permissions: PermissionKey[];
  isSystem: boolean;
  isPlatformWide: boolean;
  createdAt: string;
  updatedAt: string;
}

export type UserStatus = 'active' | 'inactive' | 'revoked';

export interface UserAccount {
  id: string;
  fullName: string;
  email: string;
  roleId: SystemRoleId;
  pharmacyId: string | null; // null exclusively for platform-wide super_admin
  status: UserStatus;
  phone?: string;
  jobTitle?: string;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialRecord {
  userId: string;
  email: string;
  passwordHash: string; // Salted PBKDF2-SHA256 hash only — never plaintext
  updatedAt: string;
}

export interface DocumentAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string; // Local demo only. In Supabase, replace with private Storage bucket path.
  uploadedAt: string;
}

export interface DrugLicense {
  licenseNumber: string;
  licenseType: string;
  holderName?: string;
  issueDate: string;
  expiryDate: string;
  issuingAuthority: string;
  licensedPremises?: string;
  documentPath?: string | null; // Private Supabase Storage path (`pharmacy-documents/{pharmacy_uuid}/license/...`)
  document?: DocumentAttachment | null;
  verifiedStatus: 'verified' | 'pending' | 'expired' | 'expiring_soon';
  notes?: string;
  updatedAt: string;
}

export interface DrugLicenseRecord extends DrugLicense {
  id: string;
  pharmacyId: string;
  createdAt: string;
}

export type PharmacyType = 'retail' | 'hospital';

export type StockPublicationStatus = 'published' | 'draft' | 'overdue' | 'unpublished';

export interface StockPublicationInfo {
  status: StockPublicationStatus;
  frequency: 'weekly' | 'fortnightly' | 'monthly';
  lastPublishedAt: string | null;
  nextDueAt: string | null;
  publishSourceNote?: string | null;
}

export interface WebsiteSettings {
  publicUrlSlug: string;
  publicBaseUrl?: string | null;
  subdomain?: string | null;
  customDomain?: string | null;
  isPublished: boolean;
  visibility: 'public' | 'unlisted' | 'private';
  // Pharmacy Information Display
  showLicenseInfo?: boolean;
  showLicenseBadge: boolean;
  showLicenseHolder?: boolean;
  showLicenseAddress?: boolean;
  showPharmacistInfo: boolean;
  // Medicine Stock Display
  showMedicineStock: boolean;
  showQuantities: boolean;
  showMedicineBrandName?: boolean;
  showMedicineGenericName?: boolean;
  showMedicineManufacturer?: boolean;
  showLastStockUpdate?: boolean;
  showStockPublicationInfo?: boolean;
  // Hospital Medicine Price Disclosure (strictly for hospital pharmacies)
  showPtr?: boolean;
  showPtc?: boolean;
  showMrp?: boolean;
  // Public Contact Information
  showPublicContact?: boolean;
  showOpeningHours?: boolean;
  showMapLink?: boolean;
  qrHeadline: string;
  updatedAt: string;
}

export interface Pharmacy {
  id: string;
  name: string;
  slug: string;
  ownerId?: string | null;
  pharmacyType?: PharmacyType;
  requiresHospitalPriceDisclosure?: boolean;
  licenseHolderName?: string;
  googleMapsUrl?: string;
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
  logoPath?: string | null; // Supabase Storage object path inside `pharmacy-images` bucket
  logoUrl?: string | null; // Resolved public URL for `logoPath`
  storePhotoPath?: string | null; // Supabase Storage path (`{pharmacy_uuid}/store/store-photo.webp`)
  storePhotoUrl?: string | null; // Resolved public URL for `storePhotoPath`
  profileImage?: DocumentAttachment | null; // Local demo mode attachment fallback
  isActive: boolean;
  onboardingStatus: 'active' | 'pending_review' | 'draft' | 'suspended';
  license: DrugLicense;
  website: WebsiteSettings;
  stockPublication?: StockPublicationInfo | null;
  createdAt: string;
  updatedAt: string;
}

export type MedicineAvailability = 'in_stock' | 'low_stock' | 'out_of_stock';

/**
 * Regulatory schedule classification prepared for future separate compliance registers
 * under the Drugs and Cosmetics Rules, 1945 (e.g. Rule 65, Schedule H/H1/X).
 * Do NOT treat all medicines as having identical sale-record requirements.
 */
export type DrugScheduleClass =
  | 'non_scheduled'
  | 'schedule_h'
  | 'schedule_h1'
  | 'schedule_x'
  | 'other';

/**
 * Medicine Catalogue Record (separated from individual stock batches).
 * Note: Summary fields (`stock`, `unit`, `lowStockThreshold`, `batchNumber`, `expiryDate`,
 * `isPublic`, `status`) are maintained as derived rollups from associated `MedicineBatch`
 * records so existing dashboard/report views stay consistent.
 */
export interface Medicine {
  id: string;
  pharmacyId: string;
  name: string;
  genericName: string;
  category: string;
  brand?: string;
  batchNumber?: string;
  manufacturer?: string;
  stock: number;
  unit: string;
  lowStockThreshold: number;
  expiryDate?: string;
  strength?: string;
  dosageForm?: string;
  packSize?: string;
  ptr?: number;
  ptc?: number;
  mrp?: number;
  price?: number;
  description?: string;
  isPublic: boolean;
  status: MedicineAvailability;
  scheduleClass?: DrugScheduleClass;
  updatedAt: string;
  createdAt: string;
}

/**
 * Individual Stock Batch Record — one medicine can have multiple independent batches.
 * Never combine quantities from different batches into a single expiry record.
 */
export interface MedicineBatch {
  id: string;
  medicineId: string;
  pharmacyId: string;
  batchNumber: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  lowStockThreshold: number;
  publicVisibility: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MedicineWithBatches extends Medicine {
  batches: MedicineBatch[];
  batchCount: number;
}

/**
 * Architecture prepared for a separate Stock Purchase / Receive Stock workflow
 * (Drugs and Cosmetics Rules, 1945 — Rule 65 statutory purchase record separation).
 * Preserve purchase records and invoices for the applicable statutory retention period.
 */
export interface PurchaseRecord {
  id: string;
  pharmacyId: string;
  purchaseDate: string;
  supplierName: string;
  supplierAddress: string;
  supplierDrugLicenseNumber: string;
  purchaseInvoiceNumber: string;
  medicineId: string;
  batchId: string;
  batchNumber: string;
  manufacturer: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  invoiceDocumentPath?: string | null;
  statutoryRetentionUntil?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Architecture prepared for category-specific compliance dispensing registers
 * (Schedule H, separate Schedule H1 register, and Schedule X controls).
 * STRICTLY INTERNAL: never publish patient names, prescriptions, or dispensing records
 * on the public pharmacy website.
 */
export interface ComplianceDispensingRecord {
  id: string;
  pharmacyId: string;
  scheduleClass: Exclude<DrugScheduleClass, 'non_scheduled'>;
  medicineId: string;
  batchId: string;
  batchNumber: string;
  manufacturer: string;
  expiryDate: string;
  quantityDispensed: number;
  unit: string;
  dispensedAt: string;
  prescriberName?: string;
  patientReference?: string; // Confidential — never exposed publicly
  createdAt: string;
}

export type PharmacistStatus = 'active' | 'inactive';

export interface Pharmacist {
  id: string;
  pharmacyId: string;
  fullName: string;
  registrationNumber: string;
  qualification: string;
  phone: string;
  email: string;
  registrationValidUntil: string;
  isPrimary: boolean;
  status: PharmacistStatus;
  photoPath?: string | null; // Supabase Storage path inside `pharmacy-images` ({pharmacy_uuid}/pharmacists/...)
  photoUrl?: string | null; // Resolved public URL for `photoPath`
  certificatePath?: string | null; // Private Supabase Storage path (`pharmacy-documents/{pharmacy_uuid}/pharmacists/{pharmacist_id}/...`)
  photo?: DocumentAttachment | null; // Local demo mode attachment fallback
  document?: DocumentAttachment | null;
  createdAt: string;
  updatedAt: string;
}

export type AuditModule =
  | 'auth'
  | 'inventory'
  | 'profile'
  | 'license'
  | 'pharmacists'
  | 'users'
  | 'roles'
  | 'website'
  | 'settings'
  | 'pharmacy';

export interface AuditLog {
  id: string;
  pharmacyId: string | null;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  module: AuditModule;
  entityType: string;
  entityId: string;
  summary: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  createdAt: string;
}

export interface PharmacyPreferences {
  pharmacyId: string;
  timezone: string;
  defaultUnit: string;
  lowStockThreshold: number;
  notificationEmail: string;
  emailLowStockAlerts: boolean;
  emailLicenseExpiryAlerts: boolean;
  emailTeamActivityAlerts: boolean;
  publicContactPhoneVisible: boolean;
  publicContactEmailVisible: boolean;
  updatedAt: string;
}

export interface AccountPreferences {
  compactTables: boolean;
  sessionTimeoutMinutes: number;
  sidebarExpandedGroups: string[];
  sidebarCollapsed: boolean;
  updatedAt: string;
}

export interface StoredSettings {
  pharmacyPreferences: Record<string, PharmacyPreferences>;
  accountPreferences: Record<string, AccountPreferences>;
  defaultSiteBaseUrl: string;
  updatedAt: string;
}

export interface AuthSession {
  userId: string;
  email: string;
  fullName: string;
  roleId: SystemRoleId;
  pharmacyId: string | null;
  issuedAt: string;
  expiresAt: string;
  token: string;
  provider: 'local_demo' | 'supabase';
}

export interface AuditActor {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  href: string;
  priority: 'high' | 'medium' | 'low';
  category: string;
}
