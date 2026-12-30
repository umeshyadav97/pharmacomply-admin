import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';

interface StockPublicationRow {
  id: string;
  pharmacy_id: string;
  is_published: boolean;
  last_published_at: string | null;
  publish_source_note: string | null;
  updated_at?: string | null;
}

const DEFAULT_PUBLISH_NOTE = 'Published from PharmaComply Admin Portal.';
const MAX_NOTE_LENGTH = 300;

/**
 * Pharmacy-level stock publication action (`publish` or `unpublish`).
 * Strictly uses live `public.stock_publications` columns:
 *   is_published, last_published_at, publish_source_note, updated_at
 *
 * - `publish`: updates existing row or inserts a new row with `is_published = true`
 *   and `last_published_at = now()`.
 * - `unpublish`: sets `is_published = false` WITHOUT deleting the publication record
 *   and preserves `last_published_at`.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(id);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rate = checkRateLimit(`publish-stock:${auth.user.id}:${id}`, 20, 5 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many publish requests. Please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  let body: { action?: string; note?: string };
  try {
    body = (await request.json()) as { action?: string; note?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const action = body.action === 'publish' || body.action === 'unpublish' ? body.action : null;
  if (!action) {
    return NextResponse.json(
      { error: 'Specify action as "publish" or "unpublish".' },
      { status: 400 },
    );
  }

  const { data: pharmacy, error: phErr } = await auth.admin
    .from('pharmacies')
    .select('id, name, slug, status')
    .eq('id', id)
    .maybeSingle<{ id: string; name: string; slug: string; status: string }>();

  if (phErr) {
    console.error('[publish-stock] pharmacy lookup failed:', phErr.code, phErr.message);
    return NextResponse.json({ error: 'Unable to load pharmacy record.' }, { status: 500 });
  }
  if (!pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const { data: existing, error: fetchErr } = await auth.admin
    .from('stock_publications')
    .select('id, pharmacy_id, is_published, last_published_at, publish_source_note, updated_at')
    .eq('pharmacy_id', id)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle<StockPublicationRow>();

  if (fetchErr) {
    console.error('[publish-stock] existing row lookup failed:', fetchErr.code, fetchErr.message);
    return NextResponse.json(
      { error: 'Unable to check current stock publication status.' },
      { status: 500 },
    );
  }

  const now = new Date().toISOString();
  const customNote =
    typeof body.note === 'string' && body.note.trim()
      ? body.note.trim().slice(0, MAX_NOTE_LENGTH)
      : null;

  let saved: StockPublicationRow | null = null;
  let saveErr: { code?: string; message: string } | null = null;

  if (action === 'publish') {
    const payload = {
      is_published: true,
      last_published_at: now,
      publish_source_note: customNote ?? DEFAULT_PUBLISH_NOTE,
      updated_at: now,
    };

    if (existing) {
      const result = await auth.admin
        .from('stock_publications')
        .update(payload)
        .eq('id', existing.id)
        .eq('pharmacy_id', id)
        .select('id, pharmacy_id, is_published, last_published_at, publish_source_note, updated_at')
        .single<StockPublicationRow>();
      saved = result.data;
      saveErr = result.error;
    } else {
      const result = await auth.admin
        .from('stock_publications')
        .insert({ pharmacy_id: id, ...payload })
        .select('id, pharmacy_id, is_published, last_published_at, publish_source_note, updated_at')
        .single<StockPublicationRow>();
      saved = result.data;
      saveErr = result.error;
    }
  } else {
    // Unpublish: retain record and preserve previous `last_published_at`.
    const unpublishNote =
      customNote ?? existing?.publish_source_note ?? 'Stock disclosure unpublished from Admin Portal.';
    if (existing) {
      const result = await auth.admin
        .from('stock_publications')
        .update({
          is_published: false,
          publish_source_note: unpublishNote,
          updated_at: now,
        })
        .eq('id', existing.id)
        .eq('pharmacy_id', id)
        .select('id, pharmacy_id, is_published, last_published_at, publish_source_note, updated_at')
        .single<StockPublicationRow>();
      saved = result.data;
      saveErr = result.error;
    } else {
      const result = await auth.admin
        .from('stock_publications')
        .insert({
          pharmacy_id: id,
          is_published: false,
          last_published_at: null,
          publish_source_note: unpublishNote,
          updated_at: now,
        })
        .select('id, pharmacy_id, is_published, last_published_at, publish_source_note, updated_at')
        .single<StockPublicationRow>();
      saved = result.data;
      saveErr = result.error;
    }
  }

  if (saveErr || !saved) {
    console.error('[publish-stock] save failed:', {
      code: saveErr?.code,
      message: saveErr?.message,
      pharmacyId: id,
      action,
    });
    return NextResponse.json(
      { error: 'Unable to update stock publication status right now.' },
      { status: 500 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId: id,
    actorId: auth.user.id,
    module: 'website',
    action: action === 'publish' ? 'website.stock_published' : 'website.stock_unpublished',
    entityType: 'stock_publication',
    entityId: saved.id,
    summary:
      action === 'publish'
        ? `Published stock disclosure for "${pharmacy.name}".`
        : `Unpublished stock disclosure for "${pharmacy.name}".`,
    beforeData: existing
      ? {
          isPublished: existing.is_published,
          lastPublishedAt: existing.last_published_at,
          publishSourceNote: existing.publish_source_note,
        }
      : null,
    afterData: {
      isPublished: saved.is_published,
      lastPublishedAt: saved.last_published_at,
      publishSourceNote: saved.publish_source_note,
    },
  });

  return NextResponse.json({
    stockPublication: {
      status: saved.is_published ? 'published' : 'unpublished',
      frequency: 'weekly',
      lastPublishedAt: saved.last_published_at,
      nextDueAt: null,
      publishSourceNote: saved.publish_source_note,
    },
  });
}
