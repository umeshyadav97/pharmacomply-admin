import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdmin, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { CallerProfile, createSupabaseServer } from '@/lib/supabase/server';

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
      return m === 'auth' || a.startsWith('auth.') || a.includes('login') || a.includes('logout') || a.includes('password_reset');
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

interface RawActivityRow {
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
          'Supabase server credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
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

  const admin = createSupabaseAdmin();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id, is_active')
    .eq('id', user.id)
    .single<CallerProfile>();

  if (profileError || !profile || !profile.is_active) {
    return NextResponse.json({ error: 'Forbidden: active account required.' }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(sp.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(sp.get('pageSize') || '10', 10) || 10));
  const search = (sp.get('search') || '').trim().toLowerCase();
  const moduleFilter = (sp.get('module') || 'all').trim().toLowerCase();
  const actionType = (sp.get('actionType') || 'all').trim().toLowerCase();
  const from = sp.get('from');
  const to = sp.get('to');

  // Prefer central `activity_logs` table; fall back to `audit_logs` if migration not applied yet.
  let sourceTable: 'activity_logs' | 'audit_logs' = 'activity_logs';
  let query = admin
    .from('activity_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false });

  if (profile.role !== 'super_admin') {
    if (!profile.pharmacy_id) {
      return NextResponse.json({
        source: sourceTable,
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

  // Use bounded server-side range when no post-join filter is needed.
  const canDirectPaginate = !search && actionType === 'all';
  if (canDirectPaginate) {
    const start = (page - 1) * pageSize;
    query = query.range(start, start + pageSize - 1);
  } else {
    query = query.limit(500);
  }

  let { data: rawRows, error: queryError, count } = await query;

  if (queryError) {
    sourceTable = 'audit_logs';
    let fallbackQuery = admin
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });
    if (profile.role !== 'super_admin') {
      fallbackQuery = fallbackQuery.eq('pharmacy_id', profile.pharmacy_id!);
    }
    if (from) fallbackQuery = fallbackQuery.gte('created_at', from);
    if (to) fallbackQuery = fallbackQuery.lte('created_at', to);
    if (canDirectPaginate) {
      const start = (page - 1) * pageSize;
      fallbackQuery = fallbackQuery.range(start, start + pageSize - 1);
    } else {
      fallbackQuery = fallbackQuery.limit(500);
    }
    const fallback = await fallbackQuery;
    if (fallback.error) {
      return NextResponse.json({ error: fallback.error.message }, { status: 500 });
    }
    rawRows = fallback.data;
    count = fallback.count;
  }

  const rows = (rawRows ?? []) as RawActivityRow[];

  const pharmacyIds = Array.from(
    new Set(rows.map((r) => r.pharmacy_id).filter((id): id is string => Boolean(id))),
  );
  const actorIds = Array.from(
    new Set(rows.map((r) => r.actor_id).filter((id): id is string => Boolean(id))),
  );

  const [pharmaciesRes, actorsRes] = await Promise.all([
    pharmacyIds.length
      ? admin.from('pharmacies').select('id, name, slug').in('id', pharmacyIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? admin.from('profiles').select('id, full_name, role').in('id', actorIds)
      : Promise.resolve({ data: [] }),
  ]);

  const pharmacyMap = new Map<string, { name: string; slug: string }>();
  for (const p of (pharmaciesRes.data ?? []) as Array<{ id: string; name: string; slug: string }>) {
    pharmacyMap.set(p.id, { name: p.name, slug: p.slug });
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
      r.summary ||
      `${r.action.replace(/[._]/g, ' ')}${recordId ? ` (${recordId})` : ''}`;

    return {
      id: r.id,
      pharmacyId: r.pharmacy_id,
      pharmacyName: pharmacy?.name ?? null,
      actorId: r.actor_id ?? '',
      actorName: actor?.fullName ?? 'System',
      actorEmail: '',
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
    source: sourceTable,
    items,
    total,
    page,
    pageSize,
  });
}
