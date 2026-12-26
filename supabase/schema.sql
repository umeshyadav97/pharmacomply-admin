-- PharmaComply multi-tenant schema (aligned with two-role onboarding flow).
-- Review and test policies in a staging Supabase project before production use.

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('super_admin', 'pharmacy_owner');
  end if;
end $$;

create table if not exists public.pharmacies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  address text not null,
  city text,
  district text,
  state text,
  pin_code text,
  latitude text,
  longitude text,
  phone text,
  email text,
  opening_hours text,
  about text,
  licence_number text,
  licence_expiry date,
  status text not null default 'active' check (status in ('active', 'inactive')),
  is_active boolean not null default true,
  onboarding_status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.app_role not null default 'pharmacy_owner',
  pharmacy_id uuid references public.pharmacies(id),
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_owner_requires_pharmacy check (
    role = 'super_admin' or pharmacy_id is not null
  )
);

-- Prevent duplicate active pharmacy_owner assignments for the same pharmacy.
create unique index if not exists profiles_one_active_owner_per_pharmacy
  on public.profiles (pharmacy_id)
  where role = 'pharmacy_owner' and is_active = true;

create table if not exists public.medicines (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies(id) on delete cascade,
  name text not null,
  generic_name text,
  brand text,
  manufacturer text,
  batch_number text,
  category text default 'General',
  stock numeric not null default 0 check (stock >= 0),
  unit text not null default 'Strips',
  low_stock_threshold numeric not null default 5 check (low_stock_threshold >= 0),
  expiry_date date,
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pharmacists (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies(id) on delete cascade,
  full_name text not null,
  registration_number text not null,
  qualification text,
  phone text,
  email text,
  registration_valid_until date,
  is_primary boolean not null default false,
  document_path text,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies(id) on delete cascade,
  kind text not null,
  file_path text not null,
  expires_on date,
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid references public.pharmacies(id),
  actor_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create or replace function public.current_role()
returns public.app_role
language sql stable security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active = true
$$;

create or replace function public.current_pharmacy_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select pharmacy_id from public.profiles where id = auth.uid() and is_active = true
$$;

alter table public.pharmacies enable row level security;
alter table public.profiles enable row level security;
alter table public.medicines enable row level security;
alter table public.pharmacists enable row level security;
alter table public.documents enable row level security;
alter table public.audit_logs enable row level security;

-- Profiles policies
create policy "profile self or super admin read" on public.profiles
  for select using (id = auth.uid() or public.current_role() = 'super_admin');
create policy "super admin insert profiles" on public.profiles
  for insert with check (public.current_role() = 'super_admin');
create policy "super admin update profiles" on public.profiles
  for update using (public.current_role() = 'super_admin');

-- Pharmacies policies
create policy "tenant pharmacy read" on public.pharmacies
  for select using (public.current_role() = 'super_admin' or id = public.current_pharmacy_id());
create policy "super admin insert pharmacy" on public.pharmacies
  for insert with check (public.current_role() = 'super_admin');
create policy "tenant pharmacy update" on public.pharmacies
  for update using (public.current_role() = 'super_admin' or id = public.current_pharmacy_id())
  with check (
    public.current_role() = 'super_admin'
    or (
      id = public.current_pharmacy_id()
      and slug = (select p.slug from public.pharmacies p where p.id = public.current_pharmacy_id())
    )
  );

-- Tenant-scoped records
create policy "tenant medicine access" on public.medicines
  for all using (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id())
  with check (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id());

create policy "tenant pharmacist access" on public.pharmacists
  for all using (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id())
  with check (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id());

create policy "tenant document access" on public.documents
  for all using (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id())
  with check (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id());

create policy "tenant audit read" on public.audit_logs
  for select using (public.current_role() = 'super_admin' or pharmacy_id = public.current_pharmacy_id());
create policy "authenticated audit insert" on public.audit_logs
  for insert with check (
    public.current_role() = 'super_admin'
    or (actor_id = auth.uid() and pharmacy_id = public.current_pharmacy_id())
  );

-- Public pharmacy website note (/p/[slug] and /p/[slug]/medicine-stock):
-- Always filter public queries by `pharmacies.status = 'active'` (and `is_active = true`)
-- so deactivated pharmacies are unavailable publicly while retained for Super Admin.
