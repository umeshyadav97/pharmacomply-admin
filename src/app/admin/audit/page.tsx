'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, History, RefreshCw, Search } from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { useToast } from '@/components/toast-provider';
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  Input,
  LoadingState,
  Modal,
  Select,
  Title,
} from '@/components/ui';
import { repositories } from '@/lib/repositories';
import { AuditLog, AuditModule } from '@/lib/types';
import { formatDateTime } from '@/lib/utils';

const PAGE_SIZE = 10;

const MODULES: AuditModule[] = [
  'auth',
  'inventory',
  'profile',
  'license',
  'pharmacists',
  'users',
  'roles',
  'website',
  'settings',
  'pharmacy',
];

type ActionTypeFilter =
  | 'all'
  | 'created'
  | 'updated'
  | 'deleted'
  | 'activated'
  | 'deactivated'
  | 'published'
  | 'auth';

const ACTION_TYPE_LABELS: Record<Exclude<ActionTypeFilter, 'all'>, string> = {
  created: 'Created',
  updated: 'Updated',
  deleted: 'Deleted',
  activated: 'Activated',
  deactivated: 'Deactivated',
  published: 'Published',
  auth: 'Login / Authentication',
};

type DateRangeFilter = 'all' | 'today' | 'last_7_days' | 'last_30_days' | 'custom';

interface AuditDisplayLog extends AuditLog {
  pharmacyName?: string | null;
}

const SENSITIVE_KEY_RE =
  /password|secret|token|service.?role|api.?key|authorization|credential|hash/i;

function classifyActionType(
  action: string,
  moduleName: string,
): Exclude<ActionTypeFilter, 'all'> {
  const a = action.toLowerCase();
  const m = moduleName.toLowerCase();
  if (
    m === 'auth' ||
    a.startsWith('auth.') ||
    a.includes('login') ||
    a.includes('logout') ||
    a.includes('password_reset')
  ) {
    return 'auth';
  }
  if (a.includes('delet') || a.includes('remov') || a.includes('revok')) {
    return 'deleted';
  }
  if (a.includes('deactivat') || a.includes('suspend')) {
    return 'deactivated';
  }
  if (a.includes('reactivat') || a.includes('activat')) {
    return 'activated';
  }
  if (a.includes('publish')) {
    return 'published';
  }
  if (a.includes('creat') || a.includes('add') || a.includes('import')) {
    return 'created';
  }
  return 'updated';
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

interface DiffRow {
  field: string;
  before: string;
  after: string;
}

function computeChangedRows(
  prev?: Record<string, unknown> | null,
  next?: Record<string, unknown> | null,
): DiffRow[] {
  const prevObj = prev ?? {};
  const nextObj = next ?? {};
  const keys = Array.from(new Set([...Object.keys(prevObj), ...Object.keys(nextObj)]));
  const rows: DiffRow[] = [];

  for (const key of keys) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    const beforeVal = prevObj[key];
    const afterVal = nextObj[key];
    if (JSON.stringify(beforeVal) === JSON.stringify(afterVal)) continue;
    rows.push({
      field: formatFieldLabel(key),
      before: prev ? formatDiffValue(beforeVal) : '—',
      after: next ? formatDiffValue(afterVal) : '—',
    });
  }

  return rows;
}

function computeLocalDateBounds(
  preset: DateRangeFilter,
  customFrom: string,
  customTo: string,
): { fromIso: string | null; toIso: string | null } {
  if (preset === 'all') return { fromIso: null, toIso: null };

  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { fromIso: start.toISOString(), toIso: end.toISOString() };
  }
  if (preset === 'last_7_days') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { fromIso: start.toISOString(), toIso: end.toISOString() };
  }
  if (preset === 'last_30_days') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { fromIso: start.toISOString(), toIso: end.toISOString() };
  }

  // Custom date range in user's local timezone.
  let fromIso: string | null = null;
  let toIso: string | null = null;
  if (customFrom) {
    const [y, m, d] = customFrom.split('-').map(Number);
    if (y && m && d) {
      fromIso = new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
    }
  }
  if (customTo) {
    const [y, m, d] = customTo.split('-').map(Number);
    if (y && m && d) {
      toIso = new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
    }
  }
  return { fromIso, toIso };
}

function AuditContent() {
  const toast = useToast();
  const { session, activePharmacyId, isRealSuperAdmin, pharmacies, dataRevision } = useWorkspace();
  const pharmaciesRef = useRef(pharmacies);
  pharmaciesRef.current = pharmacies;

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dataSource, setDataSource] = useState<'supabase' | 'local'>('local');

  const [logs, setLogs] = useState<AuditDisplayLog[]>([]);
  const [serverTotal, setServerTotal] = useState<number>(0);

  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState<'all' | AuditModule>('all');
  const [actionTypeFilter, setActionTypeFilter] = useState<ActionTypeFilter>('all');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditDisplayLog | null>(null);

  const { fromIso, toIso } = useMemo(
    () => computeLocalDateBounds(dateRange, customFrom, customTo),
    [dateRange, customFrom, customTo],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      if (session?.provider === 'supabase') {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
          module: moduleFilter,
          actionType: actionTypeFilter,
        });
        if (search.trim()) params.set('search', search.trim());
        if (fromIso) params.set('from', fromIso);
        if (toIso) params.set('to', toIso);

        const res = await fetch(`/api/admin/audit?${params.toString()}`);
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          items?: AuditDisplayLog[];
          total?: number;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Unable to load activity logs from Supabase.');
        }
        setDataSource('supabase');
        setLogs(body.items ?? []);
        setServerTotal(body.total ?? 0);
      } else {
        const list = isRealSuperAdmin
          ? await repositories.audit.listAll()
          : activePharmacyId
            ? await repositories.audit.listByPharmacy(activePharmacyId)
            : [];
        setDataSource('local');
        setLogs(
          list.map((entry) => ({
            ...entry,
            pharmacyName: entry.pharmacyId
              ? pharmaciesRef.current.find((p) => p.id === entry.pharmacyId)?.name ?? null
              : null,
          })),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load activity logs.';
      setLoadFailed(true);
      toast.error('Activity Logs could not be loaded', msg);
    } finally {
      setLoading(false);
    }
  }, [
    session?.provider,
    page,
    moduleFilter,
    actionTypeFilter,
    search,
    fromIso,
    toIso,
    isRealSuperAdmin,
    activePharmacyId,
    toast,
  ]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  // Only show action types that actually have matching events in the loaded records.
  const availableActionTypes = useMemo(() => {
    const present = new Set<Exclude<ActionTypeFilter, 'all'>>();
    for (const entry of logs) {
      present.add(classifyActionType(entry.action, entry.module));
    }
    const order: Array<Exclude<ActionTypeFilter, 'all'>> = [
      'created',
      'updated',
      'deleted',
      'activated',
      'deactivated',
      'published',
      'auth',
    ];
    return order.filter((type) => present.has(type) || type === actionTypeFilter);
  }, [logs, actionTypeFilter]);

  const filtered = useMemo(() => {
    if (dataSource === 'supabase') return logs;
    const q = search.trim().toLowerCase();
    const fromMs = fromIso ? Date.parse(fromIso) : null;
    const toMs = toIso ? Date.parse(toIso) : null;

    return logs.filter((entry) => {
      const pharmacyName =
        entry.pharmacyName ??
        (entry.pharmacyId
          ? pharmacies.find((p) => p.id === entry.pharmacyId)?.name ?? ''
          : '');
      const matchesQ =
        !q ||
        entry.summary.toLowerCase().includes(q) ||
        entry.actorName.toLowerCase().includes(q) ||
        entry.actorEmail.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.module.toLowerCase().includes(q) ||
        entry.entityId.toLowerCase().includes(q) ||
        pharmacyName.toLowerCase().includes(q);
      const matchesModule = moduleFilter === 'all' || entry.module === moduleFilter;
      const matchesAction =
        actionTypeFilter === 'all' ||
        classifyActionType(entry.action, entry.module) === actionTypeFilter;
      const ts = Date.parse(entry.createdAt);
      const matchesFrom = fromMs === null || (!Number.isNaN(ts) && ts >= fromMs);
      const matchesTo = toMs === null || (!Number.isNaN(ts) && ts <= toMs);
      return matchesQ && matchesModule && matchesAction && matchesFrom && matchesTo;
    });
  }, [dataSource, logs, search, moduleFilter, actionTypeFilter, fromIso, toIso, pharmacies]);

  const totalCount = dataSource === 'supabase' ? serverTotal : filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated =
    dataSource === 'supabase'
      ? filtered
      : filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [search, moduleFilter, actionTypeFilter, dateRange, customFrom, customTo]);

  const diffRows = useMemo(
    () => (selected ? computeChangedRows(selected.previousValue, selected.newValue) : []),
    [selected],
  );

  if (loading && logs.length === 0) return <LoadingState label="Loading activity logs..." />;

  const moduleTone = (mod: AuditModule) => {
    if (mod === 'auth') return 'blue';
    if (mod === 'license' || mod === 'roles') return 'amber';
    if (mod === 'inventory' || mod === 'website') return 'teal';
    return 'slate';
  };

  return (
    <>
      <Title
        eyebrow="Audit Trail"
        title="Activity logs"
        desc="Track actors, actions, affected records, pharmacy context, and before/after value changes across the workspace."
        action={
          loadFailed ? (
            <Btn size="sm" secondary disabled={loading} onClick={() => void load()}>
              <RefreshCw size={14} /> {loading ? 'Retrying...' : 'Retry'}
            </Btn>
          ) : undefined
        }
      />

      <Card className="mb-5 !p-4">
        <div className="grid gap-3 md:grid-cols-[1.6fr_0.9fr_1fr_0.9fr]">
          <div className="relative">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor, action, module, record ID, pharmacy, or summary..."
              className="pl-10"
            />
          </div>
          <Select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value as 'all' | AuditModule)}
            aria-label="Filter by module"
          >
            <option value="all">All modules</option>
            {MODULES.map((m) => (
              <option key={m} value={m} className="capitalize">
                {m}
              </option>
            ))}
          </Select>
          <Select
            value={actionTypeFilter}
            onChange={(e) => setActionTypeFilter(e.target.value as ActionTypeFilter)}
            aria-label="Filter by action type"
          >
            <option value="all">All actions</option>
            {availableActionTypes.map((type) => (
              <option key={type} value={type}>
                {ACTION_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
          <Select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
            aria-label="Filter by date range"
          >
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="last_7_days">Last 7 days</option>
            <option value="last_30_days">Last 30 days</option>
            <option value="custom">Custom range</option>
          </Select>
        </div>

        {dateRange === 'custom' && (
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[#eef3f1] pt-3 text-xs text-slate-500">
            <label className="flex items-center gap-2">
              <span className="font-semibold text-[#23433c]">From</span>
              <Input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="!w-auto !py-1.5 text-xs"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="font-semibold text-[#23433c]">To</span>
              <Input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="!w-auto !py-1.5 text-xs"
              />
            </label>
            <span className="text-[11px] text-slate-400">Filtered in your local timezone</span>
          </div>
        )}
      </Card>

      <Card className="!p-0 overflow-hidden">
        {paginated.length === 0 ? (
          <EmptyState
            icon={<History size={24} />}
            title={loadFailed ? 'Activity logs unavailable' : 'No matching activity logs'}
            description={
              loadFailed
                ? 'Could not load recorded events right now. Use Retry to try again manually.'
                : 'Adjust your search, module, action, or date filters to view recorded events.'
            }
            action={
              loadFailed ? (
                <Btn size="sm" secondary disabled={loading} onClick={() => void load()}>
                  <RefreshCw size={14} /> {loading ? 'Retrying...' : 'Retry'}
                </Btn>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Timestamp</th>
                  <th className="px-4 py-3.5">Actor</th>
                  <th className="px-4 py-3.5">Module / Action</th>
                  <th className="px-4 py-3.5">Affected record & summary</th>
                  <th className="px-5 py-3.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {paginated.map((entry) => {
                  const hasDiff =
                    computeChangedRows(entry.previousValue, entry.newValue).length > 0;
                  const pharmacyName =
                    entry.pharmacyName ??
                    (entry.pharmacyId
                      ? pharmacies.find((p) => p.id === entry.pharmacyId)?.name ?? null
                      : null);
                  return (
                    <tr key={entry.id} className="hover:bg-[#fafcfb]">
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-500">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="px-4 py-3.5">
                        <b className="block text-xs text-[#123b33]">{entry.actorName}</b>
                        <span className="text-[11px] text-slate-400">{entry.actorRole}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={moduleTone(entry.module)} className="capitalize">
                          {entry.module}
                        </Badge>
                        <div className="mt-1 font-mono text-[10px] text-slate-500">
                          {entry.action}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-xs font-medium text-[#123b33]">{entry.summary}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                          {pharmacyName && (
                            <>
                              <span className="font-semibold text-brand-700">
                                Pharmacy: {pharmacyName}
                              </span>
                              <span>·</span>
                            </>
                          )}
                          <span>
                            {entry.entityType} · <code>{entry.entityId}</code>
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelected(entry)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                        >
                          <Eye size={14} /> {hasDiff ? 'Diff' : 'View'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eef3f1] bg-[#fafcfb] px-5 py-3 text-xs text-slate-500">
          <span>
            Showing {totalCount ? (currentPage - 1) * PAGE_SIZE + 1 : 0}–
            {Math.min(currentPage * PAGE_SIZE, totalCount)} of {totalCount} entries
          </span>
          <div className="flex items-center gap-2">
            <Btn
              size="sm"
              secondary
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </Btn>
            <span className="px-1 font-semibold text-[#123b33]">
              Page {currentPage} of {totalPages}
            </span>
            <Btn
              size="sm"
              secondary
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight size={14} />
            </Btn>
          </div>
        </div>
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Audit log entry"
        subtitle={
          selected
            ? `${selected.module} · ${selected.action} · ${formatDateTime(selected.createdAt)}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {selected && (() => {
          const pharmacyName =
            selected.pharmacyName ??
            (selected.pharmacyId
              ? pharmacies.find((p) => p.id === selected.pharmacyId)?.name ?? selected.pharmacyId
              : null);
          return (
            <div className="space-y-4 text-xs">
              <div className="grid gap-3 rounded-xl bg-[#f7faf8] p-4 sm:grid-cols-2">
                <div>
                  <span className="text-slate-400">Actor</span>
                  <div className="mt-0.5 font-semibold text-[#123b33]">
                    {selected.actorName} ({selected.actorRole})
                  </div>
                  {selected.actorEmail && (
                    <div className="text-slate-500">{selected.actorEmail}</div>
                  )}
                </div>
                <div>
                  <span className="text-slate-400">Module / Action</span>
                  <div className="mt-0.5 flex items-center gap-2">
                    <Badge tone={moduleTone(selected.module)} className="capitalize">
                      {selected.module}
                    </Badge>
                    <code className="text-[11px] text-slate-600">{selected.action}</code>
                  </div>
                  <div className="mt-1 text-slate-500">
                    {selected.entityType}: <code>{selected.entityId}</code>
                  </div>
                </div>
                {pharmacyName && (
                  <div>
                    <span className="text-slate-400">Pharmacy</span>
                    <div className="mt-0.5 font-semibold text-[#123b33]">{pharmacyName}</div>
                  </div>
                )}
                <div>
                  <span className="text-slate-400">Timestamp</span>
                  <div className="mt-0.5 font-semibold text-[#123b33]">
                    {formatDateTime(selected.createdAt)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#e4ece8] p-3.5 text-sm font-medium text-[#123b33]">
                {selected.summary}
              </div>

              {diffRows.length > 0 ? (
                <div className="overflow-hidden rounded-xl border border-[#e4ece8]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f7faf8] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3.5 py-2.5">Field</th>
                        <th className="px-3.5 py-2.5 text-rose-700">Before</th>
                        <th className="px-3.5 py-2.5 text-emerald-700">After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef3f1]">
                      {diffRows.map((row) => (
                        <tr key={row.field}>
                          <td className="px-3.5 py-2.5 font-semibold text-[#123b33]">
                            {row.field}
                          </td>
                          <td className="bg-rose-50/40 px-3.5 py-2.5 font-mono text-[11px] text-rose-900">
                            {row.before}
                          </td>
                          <td className="bg-emerald-50/40 px-3.5 py-2.5 font-mono text-[11px] text-emerald-900">
                            {row.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-xl bg-[#f7faf8] p-3.5 text-xs text-slate-500">
                  No field-level before/after changes were recorded for this event.
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </>
  );
}

export default function AuditPage() {
  return (
    <PermissionGuard required={['audit.view']}>
      <AuditContent />
    </PermissionGuard>
  );
}
