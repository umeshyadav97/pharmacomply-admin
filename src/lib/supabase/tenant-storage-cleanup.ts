import type { SupabaseClient } from '@supabase/supabase-js';

export const TENANT_STORAGE_BUCKETS = ['pharmacy-images', 'pharmacy-documents'] as const;
export type TenantStorageBucket = (typeof TENANT_STORAGE_BUCKETS)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_PAGE_SIZE = 100;
const REMOVE_BATCH_SIZE = 50;

export interface TenantStorageJobInput {
  bucketName: TenantStorageBucket;
  paths: string[];
}

export interface StorageQueueRow {
  id: string;
  pharmacy_id: string;
  pharmacy_name: string;
  pharmacy_slug: string;
  bucket_name: string;
  object_paths: string[];
  remaining_paths: string[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  attempts: number;
  last_error: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface StorageCleanupResult {
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  removedObjects: number;
  failedObjects: number;
  jobs: Array<{
    id: string;
    bucketName: string;
    status: 'completed' | 'failed';
    removedCount: number;
    remainingCount: number;
    lastError: string | null;
  }>;
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function isSafeTenantPath(path: string, pharmacyId: string): boolean {
  return (
    typeof path === 'string' &&
    path.startsWith(`${pharmacyId}/`) &&
    !path.includes('..') &&
    !path.includes('\\')
  );
}

function isBucketNotFoundError(message?: string | null): boolean {
  return Boolean(message && /bucket.*not found|does not exist/i.test(message));
}

/**
 * Recursively lists all Storage object paths strictly beneath `{pharmacyId}/`
 * in the specified bucket. Never lists or returns paths outside the tenant prefix.
 */
export async function listPharmacyStorageObjects(
  admin: SupabaseClient,
  bucketName: TenantStorageBucket,
  pharmacyId: string,
): Promise<{ paths: string[]; skippedBucket?: boolean; error?: string }> {
  if (!isValidUuid(pharmacyId)) {
    return { paths: [], error: 'Invalid pharmacy UUID for Storage lookup.' };
  }

  const collected = new Set<string>();
  const queue: string[] = [pharmacyId];

  while (queue.length > 0) {
    const prefix = queue.shift()!;
    let offset = 0;

    while (true) {
      const { data, error } = await admin.storage.from(bucketName).list(prefix, {
        limit: LIST_PAGE_SIZE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });

      if (error) {
        if (isBucketNotFoundError(error.message)) {
          return { paths: [], skippedBucket: true };
        }
        return { paths: [], error: `Unable to list "${bucketName}": ${error.message}` };
      }

      const items = data ?? [];
      for (const item of items) {
        if (!item.name || item.name === '.' || item.name === '..') continue;
        const fullPath = `${prefix}/${item.name}`;
        if (!isSafeTenantPath(fullPath, pharmacyId)) continue;

        // In Supabase Storage list(), virtual folders have id === null and metadata === null.
        const isFolder = item.id === null && item.metadata === null;
        if (isFolder) {
          queue.push(fullPath);
        } else {
          collected.add(fullPath);
        }
      }

      if (items.length < LIST_PAGE_SIZE) break;
      offset += LIST_PAGE_SIZE;
    }
  }

  return { paths: Array.from(collected) };
}

/**
 * Snapshots all existing Storage paths across managed pharmacy buckets
 * before the database deletion transaction commits.
 */
export async function snapshotPharmacyStorageJobs(
  admin: SupabaseClient,
  pharmacyId: string,
): Promise<{ jobs: TenantStorageJobInput[]; error?: string }> {
  const jobs: TenantStorageJobInput[] = [];

  for (const bucketName of TENANT_STORAGE_BUCKETS) {
    const listed = await listPharmacyStorageObjects(admin, bucketName, pharmacyId);
    if (listed.error) {
      return { jobs: [], error: listed.error };
    }
    if (listed.paths.length > 0) {
      jobs.push({ bucketName, paths: listed.paths });
    }
  }

  return { jobs };
}

/**
 * Processes pending/failed rows in `public.tenant_storage_cleanup_queue`.
 * Retains `remaining_paths`, `attempts`, and `last_error` on any failure so
 * failed cleanups can always be retried safely without affecting other tenants.
 */
export async function processTenantStorageCleanupQueue(
  admin: SupabaseClient,
  queueIds?: string[],
): Promise<StorageCleanupResult> {
  const cleanIds = (queueIds ?? []).filter((id) => isValidUuid(id));
  if (queueIds && queueIds.length > 0 && cleanIds.length === 0) {
    return {
      totalJobs: 0,
      completedJobs: 0,
      failedJobs: 0,
      removedObjects: 0,
      failedObjects: 0,
      jobs: [],
    };
  }

  let query = admin
    .from('tenant_storage_cleanup_queue')
    .select('*')
    .in('status', ['pending', 'failed'])
    .order('created_at', { ascending: true })
    .limit(50);

  if (cleanIds.length > 0) {
    query = query.in('id', cleanIds);
  }

  const { data: rows, error: fetchError } = await query;
  if (fetchError) {
    console.error('[tenant-storage-cleanup] queue read failed:', fetchError.message);
    return {
      totalJobs: cleanIds.length,
      completedJobs: 0,
      failedJobs: cleanIds.length || 1,
      removedObjects: 0,
      failedObjects: 0,
      jobs: cleanIds.map((id) => ({
        id,
        bucketName: 'unknown',
        status: 'failed',
        removedCount: 0,
        remainingCount: 0,
        lastError: `Unable to read cleanup queue: ${fetchError.message}`,
      })),
    };
  }

  const queueRows = (rows ?? []) as StorageQueueRow[];
  const result: StorageCleanupResult = {
    totalJobs: queueRows.length,
    completedJobs: 0,
    failedJobs: 0,
    removedObjects: 0,
    failedObjects: 0,
    jobs: [],
  };

  for (const row of queueRows) {
    const nowIso = new Date().toISOString();
    const nextAttempts = (row.attempts ?? 0) + 1;

    await admin
      .from('tenant_storage_cleanup_queue')
      .update({
        status: 'in_progress',
        attempts: nextAttempts,
        updated_at: nowIso,
      })
      .eq('id', row.id);

    const allowedBucket = (TENANT_STORAGE_BUCKETS as readonly string[]).includes(row.bucket_name);
    const pathsToRemove = (row.remaining_paths ?? []).filter((p) =>
      isSafeTenantPath(p, row.pharmacy_id),
    );

    if (!allowedBucket) {
      const errMsg = `Disallowed bucket name in cleanup queue: ${row.bucket_name}`;
      await admin
        .from('tenant_storage_cleanup_queue')
        .update({
          status: 'failed',
          last_error: errMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      result.failedJobs += 1;
      result.failedObjects += pathsToRemove.length;
      result.jobs.push({
        id: row.id,
        bucketName: row.bucket_name,
        status: 'failed',
        removedCount: 0,
        remainingCount: pathsToRemove.length,
        lastError: errMsg,
      });
      continue;
    }

    const failedPaths: string[] = [];
    const errors: string[] = [];
    let removedCount = 0;

    for (let i = 0; i < pathsToRemove.length; i += REMOVE_BATCH_SIZE) {
      const batch = pathsToRemove.slice(i, i + REMOVE_BATCH_SIZE);
      const { error: removeError } = await admin.storage
        .from(row.bucket_name)
        .remove(batch);

      if (removeError) {
        if (isBucketNotFoundError(removeError.message)) {
          // Bucket does not exist, so no objects remain in it.
          removedCount += batch.length;
        } else {
          failedPaths.push(...batch);
          errors.push(removeError.message);
        }
      } else {
        removedCount += batch.length;
      }
    }

    const finishedIso = new Date().toISOString();
    if (failedPaths.length === 0) {
      await admin
        .from('tenant_storage_cleanup_queue')
        .update({
          status: 'completed',
          remaining_paths: [],
          last_error: null,
          completed_at: finishedIso,
          updated_at: finishedIso,
        })
        .eq('id', row.id);
      result.completedJobs += 1;
      result.removedObjects += removedCount;
      result.jobs.push({
        id: row.id,
        bucketName: row.bucket_name,
        status: 'completed',
        removedCount,
        remainingCount: 0,
        lastError: null,
      });
    } else {
      const lastError = errors.join(' | ').slice(0, 1000);
      await admin
        .from('tenant_storage_cleanup_queue')
        .update({
          status: 'failed',
          remaining_paths: failedPaths,
          last_error: lastError,
          updated_at: finishedIso,
        })
        .eq('id', row.id);
      result.failedJobs += 1;
      result.removedObjects += removedCount;
      result.failedObjects += failedPaths.length;
      result.jobs.push({
        id: row.id,
        bucketName: row.bucket_name,
        status: 'failed',
        removedCount,
        remainingCount: failedPaths.length,
        lastError,
      });
    }
  }

  return result;
}
