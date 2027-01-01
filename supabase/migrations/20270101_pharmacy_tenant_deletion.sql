-- PharmaComply: Complete Single-Pharmacy (Tenant) Deletion Migration
-- DECISION 1: audit_logs uses ON DELETE SET NULL (history preserved; controlled pharmacy_id detachment only).
-- DECISION 2: public.tenant_storage_cleanup_queue tracks durable retryable Storage cleanup.
--
-- SECURITY HARDENING:
-- - NO custom GUC (e.g., pharmacomply.allow_audit_detach) is trusted for authorization.
-- - Controlled audit_logs.pharmacy_id detachment requires BOTH:
--     (1) a transaction-scoped authorization row in locked-down
--         pharmacomply_internal.audit_detach_authorizations (revoked from public,
--         anon, authenticated, and service_role; RLS enabled with zero policies), AND
--     (2) engine-generated PG_CONTEXT verifying execution inside
--         public.delete_pharmacy_tenant(uuid,uuid,text,jsonb).
-- - Row immutability compares the complete OLD and NEW rows via to_jsonb()
--   excluding only pharmacy_id, so any column added in the future is automatically protected.
-- - FK migration strictly targets ONLY single-column public.audit_logs(pharmacy_id)
--   -> public.pharmacies(id) foreign keys; composite or unrelated FKs are untouched.
--
-- IMPORTANT:
-- Review carefully and execute manually in Supabase SQL Editor.
-- DO NOT run automatically against production.
-- Safe and idempotent; does NOT delete any existing pharmacy or user data.

-- ============================================================================
-- 1. Change ONLY the single-column public.audit_logs(pharmacy_id)
--    -> public.pharmacies(id) FK to ON DELETE SET NULL.
--    Composite or unrelated foreign keys are strictly untouched.
-- ============================================================================
do $$
declare
  fk record;
begin
  for fk in
    select con.conname
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_attribute src_att
      on src_att.attrelid = con.conrelid
     and src_att.attnum = con.conkey[1]
    join pg_catalog.pg_attribute ref_att
      on ref_att.attrelid = con.confrelid
     and ref_att.attnum = con.confkey[1]
    where con.conrelid = 'public.audit_logs'::regclass
      and con.confrelid = 'public.pharmacies'::regclass
      and con.contype = 'f'
      and pg_catalog.cardinality(con.conkey) = 1
      and pg_catalog.cardinality(con.confkey) = 1
      and src_att.attname = 'pharmacy_id'
      and ref_att.attname = 'id'
      and con.confdeltype <> 'n' -- 'n' = ON DELETE SET NULL
  loop
    execute pg_catalog.format(
      'alter table public.audit_logs drop constraint if exists %I',
      fk.conname
    );
  end loop;

  if not exists (
    select 1
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_attribute src_att
      on src_att.attrelid = con.conrelid
     and src_att.attnum = con.conkey[1]
    join pg_catalog.pg_attribute ref_att
      on ref_att.attrelid = con.confrelid
     and ref_att.attnum = con.confkey[1]
    where con.conrelid = 'public.audit_logs'::regclass
      and con.confrelid = 'public.pharmacies'::regclass
      and con.contype = 'f'
      and pg_catalog.cardinality(con.conkey) = 1
      and pg_catalog.cardinality(con.confkey) = 1
      and src_att.attname = 'pharmacy_id'
      and ref_att.attname = 'id'
      and con.confdeltype = 'n' -- 'n' = ON DELETE SET NULL
  ) then
    alter table public.audit_logs
      add constraint audit_logs_pharmacy_id_fkey
      foreign key (pharmacy_id) references public.pharmacies(id) on delete set null;
  end if;
end $$;

-- ============================================================================
-- 2. Private internal authorization table (NOT exposed to PostgREST).
--    Tracks active, single-transaction pharmacy_id detachment authorizations
--    issued exclusively inside public.delete_pharmacy_tenant().
--    No API role (public, anon, authenticated, or service_role) has any privilege.
-- ============================================================================
create schema if not exists pharmacomply_internal;
revoke all on schema pharmacomply_internal from public, anon, authenticated, service_role;

create table if not exists pharmacomply_internal.audit_detach_authorizations (
  pharmacy_id uuid not null,
  txid xid8 not null,
  backend_pid integer not null,
  actor_id uuid not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (pharmacy_id, txid, backend_pid)
);

alter table pharmacomply_internal.audit_detach_authorizations enable row level security;
revoke all on table pharmacomply_internal.audit_detach_authorizations
  from public, anon, authenticated, service_role;

-- ============================================================================
-- 3. Future-proof, trusted-context immutability trigger on public.audit_logs.
--    - Blocks ALL DELETEs and ALL ordinary UPDATEs (including from service_role
--      and direct SQL Editor sessions).
--    - Ignores ALL custom GUCs (pharmacomply.allow_audit_detach is completely removed).
--    - Permits ONLY setting pharmacy_id from non-NULL -> NULL when ALL hold:
--        (a) Every other column in the entire row is identical via to_jsonb()
--            (automatically covers any columns added in future migrations).
--        (b) A matching row exists in pharmacomply_internal.audit_detach_authorizations
--            for (old.pharmacy_id, pg_current_xact_id(), pg_backend_pid()).
--        (c) Engine-generated PG_CONTEXT confirms the active call stack includes
--            public.delete_pharmacy_tenant(uuid,uuid,text,jsonb) at SQL statement.
-- ============================================================================
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stack text;
  v_from_approved_rpc boolean := false;
  v_has_authorization boolean := false;
begin
  if tg_op = 'UPDATE'
     and old.pharmacy_id is not null
     and new.pharmacy_id is null
     and (pg_catalog.to_jsonb(new) - 'pharmacy_id')
         is not distinct from
         (pg_catalog.to_jsonb(old) - 'pharmacy_id')
  then
    get diagnostics v_stack = pg_context;

    v_from_approved_rpc :=
      coalesce(v_stack, '') ~
      '(^|\n)PL/pgSQL function public\.delete_pharmacy_tenant\(uuid,uuid,text,jsonb\) line [0-9]+ at SQL statement(\n|$)';

    if v_from_approved_rpc then
      select exists (
        select 1
        from pharmacomply_internal.audit_detach_authorizations authz
        where authz.pharmacy_id = old.pharmacy_id
          and authz.txid = pg_catalog.pg_current_xact_id()
          and authz.backend_pid = pg_catalog.pg_backend_pid()
      ) into v_has_authorization;

      if v_has_authorization then
        return new;
      end if;
    end if;
  end if;

  raise exception 'audit_logs records are append-only and cannot be updated or deleted.';
end;
$$;

revoke all on function public.prevent_audit_log_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_prevent_audit_log_mutation on public.audit_logs;
create trigger trg_prevent_audit_log_mutation
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

-- ============================================================================
-- 4. Durable Storage Cleanup Queue table
--    Tracks Storage object paths per deleted pharmacy so partial/failed cleanup
--    can always be inspected and retried safely without affecting other tenants.
-- ============================================================================
create table if not exists public.tenant_storage_cleanup_queue (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  pharmacy_id uuid not null,
  pharmacy_name text not null,
  pharmacy_slug text not null,
  bucket_name text not null,
  object_paths text[] not null default '{}',
  remaining_paths text[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'in_progress', 'completed', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  requested_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  completed_at timestamptz
);

create index if not exists idx_tenant_storage_cleanup_status
  on public.tenant_storage_cleanup_queue (status, created_at asc);
create index if not exists idx_tenant_storage_cleanup_pharmacy
  on public.tenant_storage_cleanup_queue (pharmacy_id);

alter table public.tenant_storage_cleanup_queue enable row level security;

-- Least privilege: zero direct public/anon/authenticated access.
-- Managed strictly by protected server-side routes using service_role.
revoke all on public.tenant_storage_cleanup_queue from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_storage_cleanup_queue to service_role;

-- ============================================================================
-- 5. Atomic Transactional Tenant Deletion RPC
--    - Runs inside a single PostgreSQL transaction (full rollback on any error).
--    - Strictly restricted to service_role (never executable by public/anon/authenticated).
--    - Defense-in-depth checks: caller must be super_admin; target must NOT
--      contain any super_admin profile.
--    - Enqueues Storage cleanup jobs inside the same transaction so paths are
--      never lost if the server process restarts before Storage removal finishes.
--    - Authorizes controlled audit_logs.pharmacy_id detachment via private
--      pharmacomply_internal.audit_detach_authorizations (immediately revoked
--      right after the single UPDATE) and writes the final immutable
--      `pharmacy.deleted` event with pharmacy_id = NULL.
-- ============================================================================
create or replace function public.delete_pharmacy_tenant(
  p_pharmacy_id uuid,
  p_actor_id uuid,
  p_expected_name text,
  p_storage_jobs jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pharmacy record;
  v_actor_role text;
  v_super_admin_attached boolean;
  v_exclusive_owner_ids uuid[] := '{}';
  v_counts jsonb;
  v_queue_ids uuid[] := '{}';
  v_job jsonb;
  v_bucket text;
  v_paths text[];
  v_qid uuid;
  v_subdomain text;
  v_custom_domain text;
  v_txid xid8;
  v_backend_pid integer;
  v_settings_count integer := 0;
  v_profiles_count integer := 0;
  v_medicines_count integer := 0;
  v_licences_count integer := 0;
  v_pharmacists_count integer := 0;
  v_stock_pubs_count integer := 0;
  v_stock_logs_count integer := 0;
  v_audit_count integer := 0;
begin
  -- Verify caller profile holds super_admin (defense in depth alongside API check).
  if p_actor_id is null then
    raise exception 'Forbidden: actor identity is required.';
  end if;

  select role into v_actor_role
  from public.profiles
  where id = p_actor_id;

  if v_actor_role is distinct from 'super_admin' then
    raise exception 'Forbidden: only super_admin can delete pharmacies.';
  end if;

  -- Lock target pharmacy row for atomic deletion.
  select id, name, slug, pharmacy_type, status, logo_path, store_photo_path
  into v_pharmacy
  from public.pharmacies
  where id = p_pharmacy_id
  for update;

  if not found then
    raise exception 'Pharmacy not found: %', p_pharmacy_id;
  end if;

  -- Server-side exact-name confirmation check.
  if pg_catalog.btrim(coalesce(p_expected_name, '')) <> v_pharmacy.name then
    raise exception 'Confirmation name does not match the pharmacy name.';
  end if;

  -- Never delete a pharmacy linked to any super_admin profile or to the acting caller.
  select exists (
    select 1 from public.profiles
    where pharmacy_id = p_pharmacy_id
      and (role = 'super_admin' or id = p_actor_id)
  ) into v_super_admin_attached;

  if v_super_admin_attached then
    raise exception 'Safety block: cannot delete a pharmacy attached to a super_admin profile.';
  end if;

  -- Capture URL metadata for the final immutable audit log entry.
  select subdomain, custom_domain
  into v_subdomain, v_custom_domain
  from public.pharmacy_settings
  where pharmacy_id = p_pharmacy_id
  limit 1;

  -- Identify exclusive pharmacy_owner accounts linked to this pharmacy.
  select coalesce(pg_catalog.array_agg(id), '{}')
  into v_exclusive_owner_ids
  from public.profiles
  where pharmacy_id = p_pharmacy_id
    and role = 'pharmacy_owner';

  -- Capture counts before deleting.
  select count(*) into v_settings_count from public.pharmacy_settings where pharmacy_id = p_pharmacy_id;
  select count(*) into v_profiles_count from public.profiles where pharmacy_id = p_pharmacy_id and role = 'pharmacy_owner';
  select count(*) into v_medicines_count from public.medicines where pharmacy_id = p_pharmacy_id;
  select count(*) into v_licences_count from public.drug_licences where pharmacy_id = p_pharmacy_id;
  select count(*) into v_pharmacists_count from public.pharmacists where pharmacy_id = p_pharmacy_id;
  select count(*) into v_stock_pubs_count from public.stock_publications where pharmacy_id = p_pharmacy_id;
  select count(*) into v_stock_logs_count from public.stock_update_logs where pharmacy_id = p_pharmacy_id;
  select count(*) into v_audit_count from public.audit_logs where pharmacy_id = p_pharmacy_id;

  -- Enqueue Storage cleanup jobs inside this transaction (never loses paths on crash).
  for v_job in select * from pg_catalog.jsonb_array_elements(coalesce(p_storage_jobs, '[]'::jsonb))
  loop
    v_bucket := pg_catalog.btrim(coalesce(v_job->>'bucketName', ''));
    select coalesce(pg_catalog.array_agg(distinct val), '{}')
    into v_paths
    from pg_catalog.jsonb_array_elements_text(coalesce(v_job->'paths', '[]'::jsonb)) as t(val)
    where val like (p_pharmacy_id::text || '/%')
      and pg_catalog.position('..' in val) = 0
      and pg_catalog.position(E'\\' in val) = 0;

    if v_bucket in ('pharmacy-images', 'pharmacy-documents')
       and pg_catalog.array_length(v_paths, 1) > 0
    then
      insert into public.tenant_storage_cleanup_queue (
        pharmacy_id, pharmacy_name, pharmacy_slug, bucket_name,
        object_paths, remaining_paths, status, requested_by
      )
      values (
        p_pharmacy_id, v_pharmacy.name, v_pharmacy.slug, v_bucket,
        v_paths, v_paths, 'pending', p_actor_id
      )
      returning id into v_qid;

      v_queue_ids := pg_catalog.array_append(v_queue_ids, v_qid);
    end if;
  end loop;

  -- Delete dependent tenant records in strict dependency order.
  delete from public.stock_update_logs where pharmacy_id = p_pharmacy_id;
  delete from public.stock_publications where pharmacy_id = p_pharmacy_id;
  delete from public.medicines where pharmacy_id = p_pharmacy_id;
  delete from public.pharmacists where pharmacy_id = p_pharmacy_id;
  delete from public.drug_licences where pharmacy_id = p_pharmacy_id;
  delete from public.pharmacy_settings where pharmacy_id = p_pharmacy_id;
  delete from public.profiles where pharmacy_id = p_pharmacy_id and role = 'pharmacy_owner';

  -- Controlled audit_logs detachment (preserves every historical row unchanged).
  -- Authorized strictly via private single-transaction record + PG_CONTEXT guard;
  -- immediately revoked after this single UPDATE statement.
  v_txid := pg_catalog.pg_current_xact_id();
  v_backend_pid := pg_catalog.pg_backend_pid();

  insert into pharmacomply_internal.audit_detach_authorizations (
    pharmacy_id, txid, backend_pid, actor_id
  )
  values (
    p_pharmacy_id, v_txid, v_backend_pid, p_actor_id
  );

  update public.audit_logs
  set pharmacy_id = null
  where pharmacy_id = p_pharmacy_id;

  delete from pharmacomply_internal.audit_detach_authorizations
  where pharmacy_id = p_pharmacy_id
    and txid = v_txid
    and backend_pid = v_backend_pid;

  -- Delete the pharmacy record (removes from public_pharmacy_profiles view & releases slug).
  delete from public.pharmacies where id = p_pharmacy_id;

  v_counts := pg_catalog.jsonb_build_object(
    'pharmacy_settings', v_settings_count,
    'profiles', v_profiles_count,
    'medicines', v_medicines_count,
    'drug_licences', v_licences_count,
    'pharmacists', v_pharmacists_count,
    'stock_publications', v_stock_pubs_count,
    'stock_update_logs', v_stock_logs_count,
    'audit_logs_detached', v_audit_count
  );

  -- Record the final immutable platform-level deletion event.
  insert into public.audit_logs (
    actor_id, pharmacy_id, module, action, entity_type, record_id, summary, before_data, after_data
  )
  values (
    p_actor_id,
    null,
    'pharmacy',
    'pharmacy.deleted',
    'pharmacy',
    p_pharmacy_id::text,
    pg_catalog.format(
      'Permanently deleted pharmacy "%s" (UUID: %s, slug: %s). Preserved %s historical audit record(s).',
      v_pharmacy.name, p_pharmacy_id::text, v_pharmacy.slug, v_audit_count
    ),
    pg_catalog.jsonb_build_object(
      'id', p_pharmacy_id,
      'name', v_pharmacy.name,
      'slug', v_pharmacy.slug,
      'pharmacyType', v_pharmacy.pharmacy_type,
      'status', v_pharmacy.status,
      'subdomain', v_subdomain,
      'customDomain', v_custom_domain,
      'logoPath', v_pharmacy.logo_path,
      'storePhotoPath', v_pharmacy.store_photo_path,
      'deletedCounts', v_counts
    ),
    pg_catalog.jsonb_build_object(
      'deleted', true,
      'exclusiveOwnerIds', v_exclusive_owner_ids,
      'storageQueueIds', v_queue_ids
    )
  );

  return pg_catalog.jsonb_build_object(
    'pharmacyId', p_pharmacy_id,
    'name', v_pharmacy.name,
    'slug', v_pharmacy.slug,
    'counts', v_counts,
    'exclusiveOwnerIds', v_exclusive_owner_ids,
    'storageQueueIds', v_queue_ids
  );
end;
$$;

-- Restrict RPC execution strictly to trusted server-side service_role.
revoke all on function public.delete_pharmacy_tenant(uuid, uuid, text, jsonb) from public;
revoke all on function public.delete_pharmacy_tenant(uuid, uuid, text, jsonb) from anon;
revoke all on function public.delete_pharmacy_tenant(uuid, uuid, text, jsonb) from authenticated;
grant execute on function public.delete_pharmacy_tenant(uuid, uuid, text, jsonb) to service_role;

notify pgrst, 'reload schema';
