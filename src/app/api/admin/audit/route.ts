import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  CallerProfile,
  createSupabaseServer,
  isAuthUserBanned,
  writeServerAuditLog,
} from '@/lib/supabase/server';

const MISSING_AUDIT_TABLE_RE = /could not find the table.*audit_logs|relation.*audit_logs.*does not exist/i;

// Strictly allow-listed client-initiated repository events.
// Authoritative server routes (auth.*, owner.*, pharmacy.deactivated/reactivated, website.*)
// already record their own events server-side to guarantee zero duplicates.
const ALLOWED_CLIENT_MODULES = new Set([
  'inventory',
  'profile',
  'license',
  'pharmacists',
  'pharmacy',
  'settings',
]);
const BLOCKED_CLIENT_ACTION_PREFIXES = ['auth.', 'owner.', 'website.'];
const BLOCKED_CLIENT_ACTIONS = new Set(['pharmacy.deactivated', 'pharmacy.reactivated']);

const SENSITIVE_KEY_RE =
  /password|secret|token|service.?role|api.?key|authorization|credential|hash/i;

function sanitizeJson(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    out[key] =
      val && typeof val === 'object' && !Array.isArray(val)
        ? sanitizeJson(val)
        : val;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function actionMatchesType(action: string, moduleName: string, actionType: string): boolean {
  const a = action.toLowerCase();
  const m = moduleName.toLowerCase();
  switch (actionType) {
    case 'auth':
      return (
        m === 'auth' ||
        a.startsWith('auth.') ||
        a.includes('login') ||
        a.includes('logout') ||
        a.includes('password_reset')
      );
    case 'created':
      return a.includes('creat') || a.includes('add') || a.includes('import');
    case 'deleted':
      return a.includes('delet') || a.includes('remov') || a.includes('revok');
    case 'activated':
      return a.includes('reactivat') || (a.includes('activat') && !a.includes('deactivat'));
    case 'deactivated':
      return a.includes('deactivat') || a.includes('suspend');
    case 'published':
      return a.includes('publish');
    case 'updated':
      return (
        a.includes('updat') ||
        a.includes('edit') ||
        a.includes('sav') ||
        a.includes('chang') ||
        a.includes('reset')
      );
    default:
      return true;
  }
}

interface RawAuditRow {
  id: string;
  actor_id: string | null;
  pharmacy_id: string | null;
  module?: string | null;
  action: string;
  entity_type?: string | null;
  record_id?: string | null;
  entity_id?: string | null;
  summary?: string | null;
  before_data?: Record<string, unknown> | null;
  after_data?: Record<string, unknown> | null;
  details?: Record<string, unknown> | null;
  created_at: string;
}

export async function GET(request: NextRequest) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      {
        error:
          'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.',
      },
      { status: 503 },
    );
  }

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

  const admin = createSupabaseAdmin();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', user.id)
    .single<CallerProfile>();

  if (profileError || !profile) {
    return NextResponse.json({ error: 'Forbidden: profile record required.' }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(sp.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(sp.get('pageSize') || '10', 10) || 10));
  const search = (sp.get('search') || '').trim().toLowerCase();
  const moduleFilter = (sp.get('module') || 'all').trim().toLowerCase();
  const actionType = (sp.get('actionType') || 'all').trim().toLowerCase();
  const from = sp.get('from');
  const to = sp.get('to');

  // Single canonical platform audit table: `public.audit_logs`.
  let query = admin
    .from('audit_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false });

  if (profile.role !== 'super_admin') {
    if (!profile.pharmacy_id) {
      return NextResponse.json({
        source: 'audit_logs',
        items: [],
        total: 0,
        page,
        pageSize,
      });
    }
    query = query.eq('pharmacy_id', profile.pharmacy_id);
  }
  if (moduleFilter !== 'all') {
    query = query.eq('module', moduleFilter);
  }
  if (from) query = query.gte('created_at', from);
  if (to) query = query.lte('created_at', to);

  const canDirectPaginate = !search && actionType === 'all';
  if (canDirectPaginate) {
    const start = (page - 1) * pageSize;
    query = query.range(start, start + pageSize - 1);
  } else {
    query = query.limit(500);
  }

  const { data: rawRows, error: queryError, count } = await query;

  if (queryError) {
    console.error('[audit_logs] query failed:', queryError.code, queryError.message);
    if (
      queryError.code === 'PGRST205' ||
      queryError.code === '42P01' ||
      MISSING_AUDIT_TABLE_RE.test(queryError.message)
    ) {
      return NextResponse.json(
        {
          error:
            'Activity Logs table (public.audit_logs) has not been created yet. Apply supabase/migrations/20261228_create_audit_logs.sql in the Supabase SQL Editor.',
          code: 'AUDIT_TABLE_MISSING',
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: 'Unable to load activity logs right now.' },
      { status: 500 },
    );
  }

  const rows = (rawRows ?? []) as RawAuditRow[];
  const pharmacyIds = Array.from(
    new Set(rows.map((r) => r.pharmacy_id).filter((id): id is string => Boolean(id))),
  );
  const actorIds = Array.from(
    new Set(rows.map((r) => r.actor_id).filter((id): id is string => Boolean(id))),
  );

  const [pharmaciesRes, actorsRes, authUsersRes] = await Promise.all([
    pharmacyIds.length
      ? admin.from('pharmacies').select('id, name, slug').in('id', pharmacyIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? admin.from('profiles').select('id, full_name, role').in('id', actorIds)
      : Promise.resolve({ data: [] }),
    profile.role === 'super_admin' && actorIds.length > 0
      ? admin.auth.admin.listUsers({ perPage: 1000 })
      : Promise.resolve({ data: { users: [] } }),
  ]);

  const pharmacyMap = new Map<string, { name: string; slug: string }>();
  for (const p of (pharmaciesRes.data ?? []) as Array<{ id: string; name: string; slug: string }>) {
    pharmacyMap.set(p.id, { name: p.name, slug: p.slug });
  }

  const emailMap = new Map<string, string>();
  for (const u of authUsersRes.data?.users ?? []) {
    if (u.email) emailMap.set(u.id, u.email);
  }

  const actorMap = new Map<string, { fullName: string; role: string }>();
  for (const a of (actorsRes.data ?? []) as Array<{ id: string; full_name: string; role: string }>) {
    actorMap.set(a.id, { fullName: a.full_name, role: a.role });
  }

  const mapped = rows.map((r) => {
    const mod = (r.module || r.action.split('.')[0] || 'pharmacy').toLowerCase();
    const actor = r.actor_id ? actorMap.get(r.actor_id) : undefined;
    const pharmacy = r.pharmacy_id ? pharmacyMap.get(r.pharmacy_id) : undefined;
    const recordId = r.record_id ?? r.entity_id ?? '';
    const summary =
      r.summary?.trim() ||
      `${r.action.replace(/[._]/g, ' ')}${recordId ? ` (${recordId})` : ''}`;

    return {
      id: r.id,
      pharmacyId: r.pharmacy_id,
      pharmacyName: pharmacy?.name ?? null,
      actorId: r.actor_id ?? '',
      actorName: actor?.fullName ?? 'System',
      actorEmail: r.actor_id ? emailMap.get(r.actor_id) ?? '' : '',
      actorRole: actor?.role ?? 'system',
      action: r.action,
      module: mod,
      entityType: r.entity_type ?? 'record',
      entityId: recordId,
      summary,
      previousValue: sanitizeJson(r.before_data ?? null),
      newValue: sanitizeJson(r.after_data ?? r.details ?? null),
      createdAt: r.created_at,
    };
  });

  const filtered = canDirectPaginate
    ? mapped
    : mapped.filter((entry) => {
        if (moduleFilter !== 'all' && entry.module !== moduleFilter) return false;
        if (actionType !== 'all' && !actionMatchesType(entry.action, entry.module, actionType)) {
          return false;
        }
        if (!search) return true;
        return (
          entry.summary.toLowerCase().includes(search) ||
          entry.actorName.toLowerCase().includes(search) ||
          entry.actorEmail.toLowerCase().includes(search) ||
          entry.action.toLowerCase().includes(search) ||
          entry.module.toLowerCase().includes(search) ||
          entry.entityId.toLowerCase().includes(search) ||
          (entry.pharmacyName ?? '').toLowerCase().includes(search)
        );
      });

  const total = canDirectPaginate ? count ?? mapped.length : filtered.length;
  const items = canDirectPaginate
    ? filtered
    : filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

  return NextResponse.json({
    source: 'audit_logs',
    items,
    total,
    page,
    pageSize,
  });
}

/**
 * Authenticated audit-event endpoint for Supabase repository mutations that execute
 * under caller RLS (medicines, stock updates, licences, pharmacists, profile, pharmacy create).
 * Actor ID, role, and tenant scoping are derived strictly from the server-verified session.
 */
export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ recorded: false, error: 'Audit service not configured.' }, { status: 503 });
  }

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

  const rate = checkRateLimit(`audit-write:${user.id}`, 60, 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { recorded: false, error: 'Too many audit log requests.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const admin = createSupabaseAdmin();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id')
    .eq('id', user.id)
    .single<CallerProfile>();

  if (profileError || !profile) {
    return NextResponse.json({ error: 'Forbidden: profile record required.' }, { status: 403 });
  }

  let body: {
    pharmacyId?: string | null;
    module?: string;
    action?: string;
    entityType?: string;
    entityId?: string;
    summary?: string;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const mod = (body.module ?? '').trim().toLowerCase();
  const action = (body.action ?? '').trim().toLowerCase();
  const entityType = (body.entityType ?? '').trim().slice(0, 64);
  const entityId = (body.entityId ?? '').trim().slice(0, 128);
  const summary = (body.summary ?? '').trim().slice(0, 400);

  if (!ALLOWED_CLIENT_MODULES.has(mod)) {
    return NextResponse.json({ error: 'Unsupported audit module.' }, { status: 400 });
  }
  if (
    !action ||
    action.length > 80 ||
    !/^[a-z0-9._-]+$/.test(action) ||
    BLOCKED_CLIENT_ACTIONS.has(action) ||
    BLOCKED_CLIENT_ACTION_PREFIXES.some((prefix) => action.startsWith(prefix))
  ) {
    return NextResponse.json({ error: 'Action is recorded exclusively by server routes.' }, { status: 400 });
  }
  if (!entityType || !entityId || !summary) {
    return NextResponse.json({ error: 'entityType, entityId, and summary are required.' }, { status: 400 });
  }

  // Enforce strict tenant isolation: Pharmacy Owners can only log against their own pharmacy.
  const requestedPharmacyId =
    typeof body.pharmacyId === 'string' && body.pharmacyId.trim() ? body.pharmacyId.trim() : null;

  let scopedPharmacyId: string | null = requestedPharmacyId;
  if (profile.role !== 'super_admin') {
    if (!profile.pharmacy_id) {
      return NextResponse.json({ error: 'Forbidden: no pharmacy assigned.' }, { status: 403 });
    }
    if (requestedPharmacyId && requestedPharmacyId !== profile.pharmacy_id) {
      return NextResponse.json(
        { error: 'Forbidden: cannot record audit logs for another pharmacy.' },
        { status: 403 },
      );
    }
    scopedPharmacyId = profile.pharmacy_id;
  }

  const writeResult = await writeServerAuditLog(admin, {
    pharmacyId: scopedPharmacyId,
    actorId: user.id,
    module: mod,
    action,
    entityType,
    entityId,
    summary,
    beforeData: body.previousValue ?? null,
    afterData: body.newValue ?? null,
  });

  if (!writeResult.ok) {
    const tableMissing =
      writeResult.code === 'PGRST205' ||
      writeResult.code === '42P01' ||
      MISSING_AUDIT_TABLE_RE.test(writeResult.error ?? '');
    return NextResponse.json(
      {
        recorded: false,
        error: tableMissing
          ? 'Activity Logs table (public.audit_logs) has not been created yet.'
          : 'Unable to record audit log entry.',
        code: tableMissing ? 'AUDIT_TABLE_MISSING' : 'AUDIT_WRITE_FAILED',
      },
      { status: tableMissing ? 503 : 500 },
    );
  }

  return NextResponse.json({ recorded: true }, { status: 201 });
}
