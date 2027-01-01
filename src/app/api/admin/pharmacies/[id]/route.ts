import { NextRequest, NextResponse } from 'next/server';
import { enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin } from '@/lib/supabase/server';
import {
  isValidUuid,
  processTenantStorageCleanupQueue,
  snapshotPharmacyStorageJobs,
} from '@/lib/supabase/tenant-storage-cleanup';

interface DeleteTenantRpcResult {
  pharmacyId: string;
  name: string;
  slug: string;
  counts: Record<string, number>;
  exclusiveOwnerIds: string[];
  storageQueueIds: string[];
}

function mapRpcErrorStatus(message: string): number {
  if (/forbidden/i.test(message)) return 403;
  if (/not found/i.test(message)) return 404;
  if (/confirmation name/i.test(message)) return 400;
  if (/safety block/i.test(message)) return 409;
  return 500;
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  // Strictly verify authenticated, non-banned Super Admin from server session cookies.
  // Never trust any actorId, role, or pharmacyId supplied in the browser payload.
  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const pharmacyId = id?.trim() ?? '';
  if (!isValidUuid(pharmacyId)) {
    return NextResponse.json({ error: 'Invalid pharmacy ID.' }, { status: 400 });
  }

  let body: { confirmName?: unknown };
  try {
    body = (await request.json()) as { confirmName?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const confirmName = typeof body.confirmName === 'string' ? body.confirmName.trim() : '';
  if (!confirmName) {
    return NextResponse.json(
      { error: 'Type the exact pharmacy name to confirm permanent deletion.' },
      { status: 400 },
    );
  }

  // Pre-check target pharmacy exists and confirmation matches before snapshotting Storage.
  const { data: target, error: lookupError } = await auth.admin
    .from('pharmacies')
    .select('id, name, slug')
    .eq('id', pharmacyId)
    .maybeSingle<{ id: string; name: string; slug: string }>();

  if (lookupError) {
    console.error('[pharmacy-delete] lookup failed:', lookupError.code, lookupError.message);
    return NextResponse.json({ error: 'Unable to load pharmacy record.' }, { status: 500 });
  }
  if (!target) {
    return NextResponse.json({ error: 'Pharmacy not found.' }, { status: 404 });
  }
  if (confirmName !== target.name) {
    return NextResponse.json(
      { error: 'Confirmation name does not match the pharmacy name.' },
      { status: 400 },
    );
  }

  // Snapshot all tenant Storage paths strictly under `{pharmacyId}/` before deleting DB records.
  // The RPC writes these paths into `public.tenant_storage_cleanup_queue` inside the same transaction.
  const storageSnapshot = await snapshotPharmacyStorageJobs(auth.admin, pharmacyId);
  if (storageSnapshot.error) {
    console.error('[pharmacy-delete] storage snapshot failed:', storageSnapshot.error);
    return NextResponse.json(
      {
        error:
          'Unable to inventory this pharmacy’s Storage files before deletion. No data was deleted.',
      },
      { status: 500 },
    );
  }

  // Execute atomic transactional tenant deletion RPC with verified session actor ID.
  const { data: rpcData, error: rpcError } = await auth.admin.rpc('delete_pharmacy_tenant', {
    p_pharmacy_id: pharmacyId,
    p_actor_id: auth.user.id,
    p_expected_name: confirmName,
    p_storage_jobs: storageSnapshot.jobs,
  });

  if (rpcError || !rpcData) {
    const rawMsg = rpcError?.message || 'Unable to delete pharmacy.';
    const status = mapRpcErrorStatus(rawMsg);
    console.error('[pharmacy-delete] RPC failed:', {
      pharmacyId,
      code: rpcError?.code,
      message: rawMsg,
    });
    return NextResponse.json(
      { error: status < 500 ? rawMsg : 'Unable to complete pharmacy deletion. No data was deleted.' },
      { status },
    );
  }

  const result = rpcData as DeleteTenantRpcResult;
  const exclusiveOwnerIds = Array.isArray(result.exclusiveOwnerIds)
    ? result.exclusiveOwnerIds
    : [];
  const storageQueueIds = Array.isArray(result.storageQueueIds) ? result.storageQueueIds : [];

  // Safely delete exclusive pharmacy_owner Auth accounts after DB transaction commit.
  const deletedOwnerAuthIds: string[] = [];
  const failedOwnerAuthDeletions: Array<{ ownerId: string; error: string }> = [];

  for (const ownerId of exclusiveOwnerIds) {
    if (!ownerId || !isValidUuid(ownerId)) continue;
    // Never touch the acting Super Admin account.
    if (ownerId === auth.user.id) {
      failedOwnerAuthDeletions.push({
        ownerId,
        error: 'Skipped deleting active Super Admin account.',
      });
      continue;
    }

    // Confirm no remaining profile row references this user before removing Auth credentials.
    const { data: remainingProfile, error: profileCheckError } = await auth.admin
      .from('profiles')
      .select('id, role, pharmacy_id')
      .eq('id', ownerId)
      .maybeSingle<{ id: string; role: string; pharmacy_id: string | null }>();

    if (profileCheckError) {
      failedOwnerAuthDeletions.push({
        ownerId,
        error: 'Could not verify profile dependencies before Auth deletion.',
      });
      continue;
    }
    if (remainingProfile) {
      failedOwnerAuthDeletions.push({
        ownerId,
        error: 'Owner account is still referenced by a profile record and was preserved.',
      });
      continue;
    }

    const { error: deleteAuthError } = await auth.admin.auth.admin.deleteUser(ownerId);
    if (deleteAuthError) {
      console.error('[pharmacy-delete] owner auth deletion failed:', {
        ownerId,
        message: deleteAuthError.message,
      });
      failedOwnerAuthDeletions.push({
        ownerId,
        error: deleteAuthError.message,
      });
    } else {
      deletedOwnerAuthIds.push(ownerId);
    }
  }

  // Process queued Storage cleanup jobs; failures stay in `tenant_storage_cleanup_queue` for retry.
  const storageCleanup = await processTenantStorageCleanupQueue(auth.admin, storageQueueIds);

  return NextResponse.json({
    deleted: true,
    pharmacyId: result.pharmacyId,
    name: result.name,
    slug: result.slug,
    counts: result.counts ?? {},
    deletedOwnerAuthIds,
    failedOwnerAuthDeletions,
    storageQueueIds,
    storageCleanup,
  });
}
