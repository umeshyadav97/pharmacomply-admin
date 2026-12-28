-- Canonical PharmaComply platform audit log migration (supersedes 20261226_activity_logs.sql).
-- Keep `stock_update_logs` separate for medicine stock update history.
-- Review and apply manually in Supabase SQL Editor — NOT applied automatically.

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  -- Intentionally NO foreign key to auth.users so historical audit entries remain intact
  -- even if an authentication user account is deleted.
  actor_id uuid,
  -- ON DELETE RESTRICT preserves audit history and prevents deleting referenced pharmacies.
  pharmacy_id uuid references public.pharmacies(id) on delete restrict,
  module text not null,
  action text not null,
  entity_type text,
  record_id text,
  summary text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

-- If an older audit_logs table exists without canonical columns, add them safely.
alter table public.audit_logs
  add column if not exists module text not null default 'system',
  add column if not exists record_id text,
  add column if not exists summary text not null default '',
  add column if not exists before_data jsonb,
  add column if not exists after_data jsonb;

-- Reconcile foreign keys idempotently if an earlier draft of audit_logs already exists:
-- 1) Drop any FK constraint on actor_id so deleting an auth user preserves actor_id history.
-- 2) Ensure pharmacy_id uses ON DELETE RESTRICT (not SET NULL or CASCADE).
do $$
declare
  fk record;
begin
  for fk in
    select con.conname
    from pg_constraint con
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.audit_logs'::regclass
      and con.contype = 'f'
      and att.attname = 'actor_id'
  loop
    execute format('alter table public.audit_logs drop constraint if exists %I', fk.conname);
  end loop;

  for fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.audit_logs'::regclass
      and con.contype = 'f'
      and att.attname = 'pharmacy_id'
      and con.confdeltype <> 'r'
  loop
    execute format('alter table public.audit_logs drop constraint if exists %I', fk.conname);
  end loop;

  if not exists (
    select 1
    from pg_constraint con
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.audit_logs'::regclass
      and con.contype = 'f'
      and att.attname = 'pharmacy_id'
      and con.confdeltype = 'r'
  ) then
    alter table public.audit_logs
      add constraint audit_logs_pharmacy_id_fkey
      foreign key (pharmacy_id) references public.pharmacies(id) on delete restrict;
  end if;
end $$;

-- Indexes for fast newest-first filtered pagination.
create index if not exists idx_audit_logs_created_at
  on public.audit_logs (created_at desc);
create index if not exists idx_audit_logs_actor_id
  on public.audit_logs (actor_id);
create index if not exists idx_audit_logs_pharmacy_id
  on public.audit_logs (pharmacy_id);
create index if not exists idx_audit_logs_module
  on public.audit_logs (module);
create index if not exists idx_audit_logs_action
  on public.audit_logs (action);

-- Enforce append-only immutability at the database level.
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs records are append-only and cannot be updated or deleted.';
end;
$$;

drop trigger if exists trg_prevent_audit_log_mutation on public.audit_logs;
create trigger trg_prevent_audit_log_mutation
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

alter table public.audit_logs enable row level security;

-- Least-privilege table grants:
-- - `anon`: no access at all.
-- - `authenticated`: SELECT only (enforced by RLS below). No direct INSERT, UPDATE, or DELETE.
-- - Trusted server routes write via `service_role`.
revoke all on public.audit_logs from anon;
revoke all on public.audit_logs from authenticated;
grant select on public.audit_logs to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'audit_logs' and policyname = 'audit_logs read super_admin or assigned pharmacy'
  ) then
    create policy "audit_logs read super_admin or assigned pharmacy" on public.audit_logs
      for select using (
        exists (
          select 1 from public.profiles p
          where p.id = auth.uid()
            and (
              p.role = 'super_admin'
              or (
                p.role = 'pharmacy_owner'
                and audit_logs.pharmacy_id is not null
                and audit_logs.pharmacy_id = p.pharmacy_id
              )
            )
        )
      );
  end if;
end $$;

-- Reload PostgREST schema cache so the API recognizes public.audit_logs immediately.
notify pgrst, 'reload schema';
