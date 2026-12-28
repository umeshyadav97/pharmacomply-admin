import { NextRequest, NextResponse } from 'next/server';
import { GeocodingError, getGeocodingProvider } from '@/lib/geocoding';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { isSupabaseMode } from '@/lib/supabase/config';
import { createSupabaseServer, isAuthUserBanned } from '@/lib/supabase/server';

const MAX_QUERY_LENGTH = 200;

/**
 * Server-side geocoding endpoint backed by a replaceable GeocodingProvider
 * (currently OpenStreetMap Nominatim).
 * Requires an authenticated, non-suspended session in Supabase mode and
 * rate-limits requests by user/IP to prevent open-proxy abuse.
 */
export async function GET(request: NextRequest) {
  let rateSubject = getClientIp(request);

  if (isSupabaseMode()) {
    const supabase = await createSupabaseServer();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    if (isAuthUserBanned(user)) {
      return NextResponse.json({ error: 'This account is currently suspended.' }, { status: 403 });
    }
    rateSubject = user.id;
  }

  const rate = checkRateLimit(`geocode:${rateSubject}`, 20, 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many location lookup requests. Please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const provider = getGeocodingProvider();
  const q = (request.nextUrl.searchParams.get('q')?.trim() ?? '').slice(0, MAX_QUERY_LENGTH);
  const lat = request.nextUrl.searchParams.get('lat')?.trim();
  const lng = request.nextUrl.searchParams.get('lng')?.trim();

  try {
    if (lat && lng) {
      const latNum = Number(lat);
      const lngNum = Number(lng);
      if (
        Number.isNaN(latNum) ||
        Number.isNaN(lngNum) ||
        latNum < -90 ||
        latNum > 90 ||
        lngNum < -180 ||
        lngNum > 180
      ) {
        return NextResponse.json({ error: 'Invalid coordinates.' }, { status: 400 });
      }
      const address = await provider.reverse(latNum, lngNum);
      return NextResponse.json({ address });
    }

    if (q.length < 3) {
      return NextResponse.json({ results: [], isBroaderMatch: false, matchedQuery: null });
    }

    const searchResponse = await provider.search(q);
    return NextResponse.json(searchResponse);
  } catch (err) {
    if (err instanceof GeocodingError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Could not reach OpenStreetMap geocoding service.' },
      { status: 502 },
    );
  }
}
