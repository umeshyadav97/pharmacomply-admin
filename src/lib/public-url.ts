import { PRODUCTION_PUBLIC_WEBSITE_URL } from '@/lib/config/platform';

export const DEFAULT_PUBLIC_SITE_ORIGIN = PRODUCTION_PUBLIC_WEBSITE_URL;
export const DEFAULT_PUBLIC_SITE_HOST = PRODUCTION_PUBLIC_WEBSITE_URL.replace(/^https?:\/\//i, '');

export interface PublicUrlConfig {
  slug?: string | null;
  publicBaseUrl?: string | null;
  subdomain?: string | null;
  customDomain?: string | null;
}

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SUBDOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const DISALLOWED_BASE_HOST_RE = /(?:^|\.)(?:workers\.dev|example|localhost)$/i;

function normalizeBaseOrigin(rawBaseUrl?: string | null): string {
  const trimmed = typeof rawBaseUrl === 'string' ? rawBaseUrl.trim() : '';
  if (!trimmed) return DEFAULT_PUBLIC_SITE_ORIGIN;

  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (
      !parsed.hostname ||
      DISALLOWED_BASE_HOST_RE.test(parsed.hostname) ||
      parsed.hostname.includes('.example')
    ) {
      return DEFAULT_PUBLIC_SITE_ORIGIN;
    }
    return `https://${parsed.hostname.toLowerCase()}`;
  } catch {
    return DEFAULT_PUBLIC_SITE_ORIGIN;
  }
}

function normalizeCustomDomain(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+.*$/, '');
  if (!cleaned || !DOMAIN_RE.test(cleaned)) return null;
  return cleaned;
}

function normalizeSubdomain(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+.*$/, '');
  if (!cleaned || !SUBDOMAIN_LABEL_RE.test(cleaned)) return null;
  return cleaned;
}

function normalizeSlug(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\s+/g, '-');
}

/**
 * Resolves a pharmacy's canonical public website URL strictly from existing database fields
 * (`pharmacies.slug`, `pharmacy_settings.public_base_url`, `subdomain`, `custom_domain`).
 *
 * Priority:
 * 1. Custom domain: https://{custom_domain}
 * 2. Subdomain: https://{subdomain}.pharmacomply.health (uses host from public_base_url when valid)
 * 3. Path-based: https://pharmacomply.health/{slug}
 *
 * Never returns workers.dev or placeholder `.example` URLs.
 */
export function buildPharmacyPublicUrl(config: PublicUrlConfig): string {
  // 1. Custom domain takes highest priority (future Premium customers).
  const customDomain = normalizeCustomDomain(config.customDomain);
  if (customDomain) {
    return `https://${customDomain}`;
  }

  const baseOrigin = normalizeBaseOrigin(config.publicBaseUrl);
  const baseHost = baseOrigin.replace(/^https:\/\//, '').replace(/^www\./, '');

  // 2. Subdomain-based pharmacy.
  const subdomain = normalizeSubdomain(config.subdomain);
  if (subdomain) {
    return `https://${subdomain}.${baseHost}`;
  }

  // 3. Path-based pharmacy.
  const slug = normalizeSlug(config.slug);
  if (!slug) {
    return baseOrigin;
  }
  return `${baseOrigin}/${slug}`;
}

/**
 * Convenience helper for Pharmacy objects loaded through workspace/repositories.
 */
export function getPharmacyPublicUrl(
  pharmacy: {
    slug: string;
    website?: {
      publicUrlSlug?: string | null;
      publicBaseUrl?: string | null;
      subdomain?: string | null;
      customDomain?: string | null;
    } | null;
  },
  slugOverride?: string | null,
): string {
  return buildPharmacyPublicUrl({
    slug: slugOverride ?? pharmacy.website?.publicUrlSlug ?? pharmacy.slug,
    publicBaseUrl: pharmacy.website?.publicBaseUrl ?? null,
    subdomain: pharmacy.website?.subdomain ?? null,
    customDomain: pharmacy.website?.customDomain ?? null,
  });
}
