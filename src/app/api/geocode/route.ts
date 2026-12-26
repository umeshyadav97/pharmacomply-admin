import { NextRequest, NextResponse } from 'next/server';

const GEOCODER_USER_AGENT = 'PharmaComplyAdminPortal/1.0 (contact@pharmacomply.example)';

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

/**
 * Server-side geocoding proxy for OpenStreetMap Nominatim.
 * Respects Nominatim usage policy by setting an identifying User-Agent header
 * server-side and limiting results cleanly.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get('q')?.trim() ?? '';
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
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        String(latNum),
      )}&lon=${encodeURIComponent(String(lngNum))}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': GEOCODER_USER_AGENT, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) {
        return NextResponse.json(
          { error: 'Unable to look up address for this pin right now.' },
          { status: 502 },
        );
      }
      const data = (await res.json()) as { display_name?: string };
      return NextResponse.json({ address: data.display_name ?? null });
    }

    if (q.length < 3) {
      return NextResponse.json({ results: [] });
    }

    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in&q=${encodeURIComponent(
      q,
    )}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': GEOCODER_USER_AGENT, Accept: 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: 'Location search is temporarily unavailable. You can still drag the pin manually.' },
        { status: 502 },
      );
    }

    const data = (await res.json()) as NominatimResult[];
    return NextResponse.json({
      results: data.map((item) => ({
        id: String(item.place_id),
        displayName: item.display_name,
        lat: Number(item.lat),
        lng: Number(item.lon),
      })),
    });
  } catch {
    return NextResponse.json(
      { error: 'Could not reach OpenStreetMap geocoding service.' },
      { status: 502 },
    );
  }
}
