/**
 * Replaceable server-side geocoding abstraction.
 * Currently uses OpenStreetMap Nominatim (respecting public usage policy:
 * identifying User-Agent, 1-second minimum request spacing, short-lived caching,
 * and zero autocomplete requests per keystroke).
 *
 * NOTE: Public Nominatim and OSM tiles have strict usage limits and are not
 * unlimited production infrastructure. Swap `getGeocodingProvider()` here when
 * moving to a dedicated/self-hosted geocoder in production.
 */

import { PLATFORM_URLS } from '@/lib/config/platform';

export interface GeocodingSearchResult {
  id: string;
  displayName: string;
  lat: number;
  lng: number;
}

export interface GeocodingSearchResponse {
  results: GeocodingSearchResult[];
  isBroaderMatch: boolean;
  matchedQuery: string | null;
}

export class GeocodingError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'GeocodingError';
    this.status = status;
  }
}

export interface GeocodingProvider {
  search(query: string): Promise<GeocodingSearchResponse>;
  reverse(lat: number, lng: number): Promise<string | null>;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MIN_REQUEST_INTERVAL_MS = 1050;

const searchCache = new Map<string, CacheEntry<GeocodingSearchResponse>>();
const reverseCache = new Map<string, CacheEntry<string | null>>();
let lastRequestAt = 0;

function readCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function paceNominatimRequest(): Promise<void> {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_REQUEST_INTERVAL_MS - elapsed));
  }
  lastRequestAt = Date.now();
}

interface NominatimRawItem {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

function getNominatimUserAgent(): string {
  const configured = process.env.GEOCODER_USER_AGENT?.trim();
  if (configured) return configured;
  return `PharmaComplyAdmin/1.0 (${PLATFORM_URLS.adminPortalUrl})`;
}

class NominatimGeocodingProvider implements GeocodingProvider {
  private async fetchJson<T>(url: string): Promise<T> {
    await paceNominatimRequest();

    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          'User-Agent': getNominatimUserAgent(),
          Accept: 'application/json',
        },
        cache: 'no-store',
      });
    } catch {
      throw new GeocodingError(
        'Could not reach OpenStreetMap geocoding service. You can still click or drag the marker manually.',
        502,
      );
    }

    if (res.status === 429) {
      throw new GeocodingError(
        'OpenStreetMap search rate limit reached. Please wait a few seconds and try again.',
        429,
      );
    }
    if (!res.ok) {
      throw new GeocodingError(
        'Location search is temporarily unavailable. You can still click the map to place the pin manually.',
        502,
      );
    }

    return (await res.json()) as T;
  }

  private async runSearch(q: string): Promise<GeocodingSearchResult[]> {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in&q=${encodeURIComponent(
      q,
    )}`;
    const data = await this.fetchJson<NominatimRawItem[]>(url);
    return (Array.isArray(data) ? data : [])
      .map((item) => ({
        id: String(item.place_id),
        displayName: item.display_name,
        lat: Number(item.lat),
        lng: Number(item.lon),
      }))
      .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng));
  }

  async search(query: string): Promise<GeocodingSearchResponse> {
    const cleaned = query.trim();
    if (cleaned.length < 3) {
      return { results: [], isBroaderMatch: false, matchedQuery: null };
    }

    const cacheKey = cleaned.toLowerCase();
    const cached = readCache(searchCache, cacheKey);
    if (cached) return cached;

    const exactResults = await this.runSearch(cleaned);
    if (exactResults.length > 0) {
      const response: GeocodingSearchResponse = {
        results: exactResults,
        isBroaderMatch: false,
        matchedQuery: cleaned,
      };
      writeCache(searchCache, cacheKey, response);
      return response;
    }

    // If a specific locality isn't indexed in OpenStreetMap (e.g. "Rajpura, Bhadohi, Uttar Pradesh, India"),
    // try ONE transparent fallback to its parent locality ("Bhadohi, Uttar Pradesh, India") and
    // clearly flag it as a broader match — never silently jump to an unrelated city.
    const parts = cleaned
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const broaderQuery = parts.slice(1).join(', ');
      if (broaderQuery.length >= 3) {
        const broaderResults = await this.runSearch(broaderQuery);
        if (broaderResults.length > 0) {
          const response: GeocodingSearchResponse = {
            results: broaderResults,
            isBroaderMatch: true,
            matchedQuery: broaderQuery,
          };
          writeCache(searchCache, cacheKey, response);
          return response;
        }
      }
    }

    const empty: GeocodingSearchResponse = {
      results: [],
      isBroaderMatch: false,
      matchedQuery: null,
    };
    writeCache(searchCache, cacheKey, empty);
    return empty;
  }

  async reverse(lat: number, lng: number): Promise<string | null> {
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const cached = readCache(reverseCache, key);
    if (cached !== undefined) return cached;

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(6),
    )}&lon=${encodeURIComponent(lng.toFixed(6))}`;
    const data = await this.fetchJson<{ display_name?: string }>(url);
    const address = typeof data.display_name === 'string' ? data.display_name : null;
    writeCache(reverseCache, key, address);
    return address;
  }
}

const activeProvider: GeocodingProvider = new NominatimGeocodingProvider();

export function getGeocodingProvider(): GeocodingProvider {
  return activeProvider;
}
