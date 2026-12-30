import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { requirePharmacyAccess, writeServerAuditLog } from '@/lib/supabase/server';

type PublicationScope = 'selected' | 'all_unpublished' | 'all_published' | 'all';

const MAX_SELECTED_IDS = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns the pharmacy's read-only stock publication status (`stock_publications.is_published`)
 * so Medicine Management can clearly inform owners whether newly published medicines are live.
 */
export async function GET(request: NextRequest) {
  const pharmacyId = request.nextUrl.searchParams.get('pharmacyId')?.trim() ?? '';
  if (!pharmacyId) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(pharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data: stockPub, error } = await auth.admin
    .from('stock_publications')
    .select('is_published, last_published_at')
    .eq('pharmacy_id', pharmacyId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ is_published: boolean; last_published_at: string | null }>();

  if (error) {
    console.error('[inventory publication GET] stock_publications lookup failed:', error.code, error.message);
    return NextResponse.json({ error: 'Unable to check stock publication status.' }, { status: 500 });
  }

  return NextResponse.json({
    stockPublicationActive: Boolean(stockPub?.is_published),
    lastStockPublishedAt: stockPub?.last_published_at ?? null,
  });
}

/**
 * Updates `public.medicines.is_published` for individual, selected, or bulk medicines
 * belonging strictly to the authorized pharmacy.
 *
 * - Never creates new columns or touches `public.stock_publications`.
 * - Enforces same-origin CSRF check, session verification, and pharmacy tenant isolation.
 * - Writes an audit log entry recording the exact count and affected scope.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  let body: {
    pharmacyId?: string;
    scope?: PublicationScope;
    medicineIds?: string[];
    isPublished?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const pharmacyId = typeof body.pharmacyId === 'string' ? body.pharmacyId.trim() : '';
  if (!pharmacyId) {
    return NextResponse.json({ error: 'Pharmacy ID is required.' }, { status: 400 });
  }

  const auth = await requirePharmacyAccess(pharmacyId);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rate = checkRateLimit(`inventory-publication:${auth.user.id}:${pharmacyId}`, 40, 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many publication updates. Please wait a moment before trying again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  if (typeof body.isPublished !== 'boolean') {
    return NextResponse.json({ error: 'isPublished must be a boolean.' }, { status: 400 });
  }
  const targetPublished = body.isPublished;

  const scope: PublicationScope | null =
    body.scope === 'selected' ||
    body.scope === 'all_unpublished' ||
    body.scope === 'all_published' ||
    body.scope === 'all'
      ? body.scope
      : null;

  if (!scope) {
    return NextResponse.json({ error: 'Invalid publication scope.' }, { status: 400 });
  }

  if (scope === 'all_unpublished' && !targetPublished) {
    return NextResponse.json(
      { error: 'Invalid action: all_unpublished scope requires isPublished = true.' },
      { status: 400 },
    );
  }
  if (scope === 'all_published' && targetPublished) {
    return NextResponse.json(
      { error: 'Invalid action: all_published scope requires isPublished = false.' },
      { status: 400 },
    );
  }

  const { data: pharmacy, error: phErr } = await auth.admin
    .from('pharmacies')
    .select('id, name, slug')
    .eq('id', pharmacyId)
    .maybeSingle<{ id: string; name: string; slug: string }>();

  if (phErr || !pharmacy) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }

  const now = new Date().toISOString();
  let query = auth.admin
    .from('medicines')
    .update({ is_published: targetPublished, updated_at: now })
    .eq('pharmacy_id', pharmacyId);

  let selectedCountRequested = 0;

  if (scope === 'selected') {
    const rawIds = Array.isArray(body.medicineIds) ? body.medicineIds : [];
    const cleanIds = Array.from(
      new Set(
        rawIds
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => UUID_RE.test(v)),
      ),
    );
    if (cleanIds.length === 0) {
      return NextResponse.json({ error: 'Select at least one valid medicine.' }, { status: 400 });
    }
    if (cleanIds.length > MAX_SELECTED_IDS) {
      return NextResponse.json(
        { error: `Maximum ${MAX_SELECTED_IDS} medicines per bulk selection.` },
        { status: 400 },
      );
    }
    selectedCountRequested = cleanIds.length;
    query = query.in('id', cleanIds);
  } else if (scope === 'all_unpublished') {
    query = query.eq('is_published', false);
  } else if (scope === 'all_published') {
    query = query.eq('is_published', true);
  }

  const { data: updatedRows, error: updErr } = await query.select('id, name, is_published');

  if (updErr) {
    console.error('[inventory publication POST] update failed:', updErr.code, updErr.message);
    return NextResponse.json(
      { error: 'Unable to update medicine publication status.' },
      { status: 500 },
    );
  }

  const updatedList = (updatedRows ?? []) as Array<{ id: string; name: string; is_published: boolean }>;
  const updatedCount = updatedList.length;

  const [{ data: allCountsRows }, { data: stockPub }] = await Promise.all([
    auth.admin.from('medicines').select('id, is_published').eq('pharmacy_id', pharmacyId),
    auth.admin
      .from('stock_publications')
      .select('is_published')
      .eq('pharmacy_id', pharmacyId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle<{ is_published: boolean }>(),
  ]);

  const countRows = (allCountsRows ?? []) as Array<{ id: string; is_published: boolean | null }>;
  const totalMedicines = countRows.length;
  const publishedCount = countRows.filter((r) => r.is_published === true).length;
  const unpublishedCount = totalMedicines - publishedCount;

  const actionLabel = targetPublished ? 'Published' : 'Unpublished';
  const scopeLabel =
    scope === 'selected'
      ? updatedCount === 1
        ? `medicine "${updatedList[0]?.name ?? ''}"`
        : `${updatedCount} selected medicines`
      : scope === 'all_unpublished'
        ? `${updatedCount} unpublished medicines`
        : scope === 'all_published'
          ? `${updatedCount} published medicines`
          : `${updatedCount} medicines`;

  await writeServerAuditLog(auth.admin, {
    pharmacyId,
    actorId: auth.user.id,
    module: 'inventory',
    action: targetPublished ? 'inventory.medicines_published' : 'inventory.medicines_unpublished',
    entityType: 'medicine',
    entityId: updatedCount === 1 ? updatedList[0]?.id ?? pharmacyId : pharmacyId,
    summary: `${actionLabel} ${scopeLabel} for "${pharmacy.name}".`,
    afterData: {
      scope,
      isPublished: targetPublished,
      selectedCountRequested: scope === 'selected' ? selectedCountRequested : undefined,
      updatedCount,
      publishedCount,
      unpublishedCount,
    },
  });

  revalidatePath('/admin/inventory');

  return NextResponse.json({
    updatedCount,
    isPublished: targetPublished,
    totalMedicines,
    publishedCount,
    unpublishedCount,
    stockPublicationActive: Boolean(stockPub?.is_published),
  });
}
