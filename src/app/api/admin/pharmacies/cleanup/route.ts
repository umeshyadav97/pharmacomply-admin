import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin } from '@/lib/supabase/server';
import {
  isValidUuid,
  processTenantStorageCleanupQueue,
} from '@/lib/supabase/tenant-storage-cleanup';

/**
 * Lists pending/failed tenant Storage cleanup jobs for Super Admin inspection.
 */
export async function GET() {
  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data, error } = await auth.admin
    .from('tenant_storage_cleanup_queue')
    .select(
      'id, pharmacy_id, pharmacy_name, pharmacy_slug, bucket_name, status, attempts, remaining_paths, last_error, created_at, updated_at, completed_at',
    )
    .in('status', ['pending', 'failed'])
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    console.error('[pharmacy-cleanup] GET failed:', error.message);
    return NextResponse.json(
      { error: 'Unable to load Storage cleanup queue.' },
      { status: 500 },
    );
  }

  return NextResponse.json({ jobs: data ?? [] });
}

/**
 * Retries pending/failed Storage cleanup jobs tracked in `public.tenant_storage_cleanup_queue`.
 * Super Admin only; strictly uses server-side service role.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let queueIds: string[] | undefined;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as { queueIds?: unknown };
      if (Array.isArray(body.queueIds)) {
        queueIds = body.queueIds.filter(
          (item): item is string => typeof item === 'string' && isValidUuid(item),
        );
      }
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const summary = await processTenantStorageCleanupQueue(auth.admin, queueIds);
  return NextResponse.json(summary);
}
