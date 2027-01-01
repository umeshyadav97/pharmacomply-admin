/**
 * Central UI feature-visibility flags for temporary section toggling.
 * Underlying components, APIs, database columns, and Storage implementations
 * remain intact so any section can be reactivated by flipping its flag to `true`.
 */
export const FEATURES = {
  /** Controls visibility of the Drug Licence Document upload section in Add/Edit Licence modal. */
  showDrugLicenseDocumentUpload: false,
  /** Controls visibility of the Registration Certificate upload section in Add/Edit Pharmacist modal. */
  showPharmacistCertificateUpload: false,
} as const;
