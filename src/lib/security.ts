import { NextRequest } from 'next/server';

const SAFE_ORIGIN_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 2000;

function pruneBuckets(now: number): void {
  if (rateBuckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of rateBuckets.entries()) {
    if (bucket.resetAt <= now) rateBuckets.delete(key);
  }
  if (rateBuckets.size >= MAX_BUCKETS) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey) rateBuckets.delete(oldestKey);
  }
}

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF protection for cookie-authenticated mutating requests.
 * Rejects cross-origin POST/PUT/PATCH/DELETE calls where Origin or Referer
 * does not match the request origin or configured NEXT_PUBLIC_SITE_URL.
 */
export function enforceSameOrigin(
  request: NextRequest,
): { ok: true } | { ok: false; status: 403; error: string } {
  if (SAFE_ORIGIN_METHODS.has(request.method.toUpperCase())) {
    return { ok: true };
  }

  const allowedOrigins = new Set<string>();
  const reqOrigin = normalizeOrigin(request.nextUrl.origin);
  if (reqOrigin) allowedOrigins.add(reqOrigin);
  const configuredOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (configuredOrigin) allowedOrigins.add(configuredOrigin);

  const originHeader = request.headers.get('origin');
  if (originHeader) {
    const parsedOrigin = normalizeOrigin(originHeader);
    if (!parsedOrigin || !allowedOrigins.has(parsedOrigin)) {
      return { ok: false, status: 403, error: 'Cross-origin request blocked.' };
    }
    return { ok: true };
  }

  const refererHeader = request.headers.get('referer');
  if (refererHeader) {
    const parsedReferer = normalizeOrigin(refererHeader);
    if (!parsedReferer || !allowedOrigins.has(parsedReferer)) {
      return { ok: false, status: 403, error: 'Cross-origin request blocked.' };
    }
    return { ok: true };
  }

  // Non-browser callers without Origin/Referer cannot carry browser ambient CSRF cookies
  // automatically, and protected endpoints still enforce Supabase session auth.
  return { ok: true };
}

/**
 * Extracts client IP safely behind Cloudflare / standard reverse proxies.
 */
export function getClientIp(request: NextRequest): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

/**
 * Best-effort fixed-window rate limiter safe for local Node and single-isolate Workers.
 * NOTE: For distributed multi-region enforcement in production, pair with Cloudflare
 * WAF Rate Limiting rules on `/api/admin/*` and `/api/geocode`.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number } {
  const now = Date.now();
  pruneBuckets(now);

  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1) };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, remaining: Math.max(0, limit - current.count) };
}

/**
 * Returns a strict trusted site origin for server-generated auth redirects.
 * Never trusts spoofable request `Origin` headers.
 */
export function getTrustedSiteOrigin(request: NextRequest): string {
  const configured = normalizeOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;
  return request.nextUrl.origin;
}
