export const PRODUCTION_PUBLIC_WEBSITE_URL = 'https://pharmacomply.health';
export const PRODUCTION_ADMIN_PORTAL_URL = 'https://admin.pharmacomply.health';

const LEGACY_OR_PLACEHOLDER_HOST_RE = /(?:^|\.)(?:workers\.dev|example|localhost)$/i;

function normalizePlatformOrigin(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    if (
      !parsed.hostname ||
      LEGACY_OR_PLACEHOLDER_HOST_RE.test(parsed.hostname) ||
      parsed.hostname.includes('.example')
    ) {
      return fallback;
    }
    return `https://${parsed.hostname.toLowerCase()}`;
  } catch {
    return fallback;
  }
}

/**
 * Centralized platform domain configuration (single source of truth).
 * Never falls back to legacy `workers.dev` URLs or placeholder `.example` domains.
 */
export const PLATFORM_URLS = {
  /** Base URL for the customer-facing Public Website. */
  publicWebsiteUrl: normalizePlatformOrigin(
    process.env.NEXT_PUBLIC_PUBLIC_SITE_URL,
    PRODUCTION_PUBLIC_WEBSITE_URL,
  ),
  /** Base URL for the internal PharmaComply Admin Portal. */
  adminPortalUrl: normalizePlatformOrigin(
    process.env.NEXT_PUBLIC_ADMIN_URL ?? process.env.NEXT_PUBLIC_SITE_URL,
    PRODUCTION_ADMIN_PORTAL_URL,
  ),
} as const;
