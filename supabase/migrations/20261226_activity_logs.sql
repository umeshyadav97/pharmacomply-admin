-- =============================================================================
-- DEPRECATED / SUPERSEDED — DO NOT RUN THIS MIGRATION.
-- Canonical table is `public.audit_logs`.
-- Apply `supabase/migrations/20261228_create_audit_logs.sql` instead.
-- Keep `stock_update_logs` separate for medicine stock update history.
-- =============================================================================

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  pharmacy_id uuid references public.pharmacies(id) on delete set null,
  module text not null,
  action text not null,
  entity_type text,
  record_id text,
  summary text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

-- Indexes for filtered, newest-first server-side pagination.
create index if not exists idx_activity_logs_created_at
  on public.activity_logs (created_at desc);
create index if not exists idx_activity_logs_actor_id
  on public.activity_logs (actor_id);
create index if not exists idx_activity_logs_pharmacy_id
  on public.activity_logs (pharmacy_id);
create index if not exists idx_activity_logs_module
  on public.activity_logs (module);
create index if not exists idx_activity_logs_action
  on public.activity_logs (action);

-- Append-only protection at the database level (no UPDATE or DELETE allowed).
create or replace function public.prevent_activity_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'activity_logs records are append-only and cannot be updated or deleted.';
end;
$$;

drop trigger if exists trg_prevent_activity_log_mutation on public.activity_logs;
create trigger trg_prevent_activity_log_mutation
  before update or delete on public.activity_logs
  for each row execute function public.prevent_activity_log_mutation();

alter table public.activity_logs enable row level security;

-- Revoke update/delete privileges for client roles as defense-in-depth.
revoke update, delete on public.activity_logs from anon, authenticated;

-- Read policies: Super Admin reads platform-wide; Pharmacy Owner reads only their own pharmacy.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'activity_logs' and policyname = 'activity_logs read scoped'
  ) then
    create policy "activity_logs read scoped" on public.activity_logs
      for select using (
        public.current_role() = 'super_admin'
        or (
          public.current_role() = 'pharmacy_owner'
          and pharmacy_id is not null
          and pharmacy_id = public.current_pharmacy_id()
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'activity_logs' and policyname = 'activity_logs insert scoped'
  ) then
    create policy "activity_logs insert scoped" on public.activity_logs
      for insert with check (
        actor_id = auth.uid()
        and (
          public.current_role() = 'super_admin'
          or pharmacy_id = public.current_pharmacy_id()
        )
      );
  end if;
end $$;

-- IMPORTANT:
-- Do NOT store passwords, reset tokens, access tokens, service-role keys,
-- or unnecessary personal data inside `before_data` / `after_data`.
-- Avoid duplicate entries when recording an event from both a server action and a trigger.
