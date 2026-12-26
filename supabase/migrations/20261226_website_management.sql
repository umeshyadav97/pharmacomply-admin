-- PharmaComply migration: Website Management settings & stock publication metadata.
-- Idempotent and safe to run on an existing staging/production Supabase project.

-- 1. Extend pharmacies table with pharmacy type, separate licence holder, and maps link.
alter table public.pharmacies
  add column if not exists pharmacy_type text not null default 'retail'
    check (pharmacy_type in ('retail', 'hospital')),
  add column if not exists requires_hospital_price_disclosure boolean not null default false,
  add column if not exists licence_holder_name text,
  add column if not exists licensed_premises text,
  add column if not exists google_maps_url text,
  add column if not exists status text not null default 'active'
    check (status in ('active', 'inactive'));

-- 2. Ensure medicine disclosure & hospital pricing fields exist (no duplicate pricing in settings).
alter table public.medicines
  add column if not exists strength text,
  add column if not exists dosage_form text,
  add column if not exists pack_size text,
  add column if not exists ptr numeric check (ptr is null or ptr >= 0),
  add column if not exists ptc numeric check (ptc is null or ptc >= 0),
  add column if not exists mrp numeric check (mrp is null or mrp >= 0);

-- 3. Pharmacy Website Management settings (one row per pharmacy, tenant-isolated).
create table if not exists public.pharmacy_settings (
  pharmacy_id uuid primary key references public.pharmacies(id) on delete cascade,
  is_published boolean not null default false,
  visibility text not null default 'private'
    check (visibility in ('public', 'unlisted', 'private')),
  qr_headline text not null default '',
  -- Pharmacy Information Display
  show_license_info boolean not null default true,
  show_license_badge boolean not null default true,
  show_licence_holder boolean not null default false,
  show_licence_address boolean not null default false,
  show_pharmacist_info boolean not null default true,
  -- Medicine Stock Display
  show_medicine_stock boolean not null default true,
  show_quantities boolean not null default false,
  show_medicine_brand_name boolean not null default false,
  show_medicine_generic_name boolean not null default false,
  show_medicine_manufacturer boolean not null default false,
  show_last_stock_update boolean not null default true,
  show_stock_publication_info boolean not null default true,
  -- Hospital Medicine Price Disclosure (only applicable to hospital pharmacies)
  show_ptr boolean not null default false,
  show_ptc boolean not null default false,
  show_mrp boolean not null default false,
  -- Public Contact Information
  show_public_contact boolean not null default true,
  show_opening_hours boolean not null default true,
  show_map_link boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- If upgrading an existing pharmacy_settings table, add only missing columns.
alter table public.pharmacy_settings
  add column if not exists show_license_info boolean not null default true,
  add column if not exists show_licence_holder boolean not null default false,
  add column if not exists show_licence_address boolean not null default false,
  add column if not exists show_medicine_brand_name boolean not null default false,
  add column if not exists show_medicine_generic_name boolean not null default false,
  add column if not exists show_medicine_manufacturer boolean not null default false,
  add column if not exists show_last_stock_update boolean not null default true,
  add column if not exists show_stock_publication_info boolean not null default true,
  add column if not exists show_ptr boolean not null default false,
  add column if not exists show_ptc boolean not null default false,
  add column if not exists show_mrp boolean not null default false,
  add column if not exists show_public_contact boolean not null default true,
  add column if not exists show_opening_hours boolean not null default true,
  add column if not exists show_map_link boolean not null default false;

alter table public.pharmacy_settings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'pharmacy_settings' and policyname = 'tenant pharmacy_settings access'
  ) then
    create policy "tenant pharmacy_settings access" on public.pharmacy_settings
      for all using (
        public.current_role() = 'super_admin'
        or pharmacy_id = public.current_pharmacy_id()
      )
      with check (
        public.current_role() = 'super_admin'
        or pharmacy_id = public.current_pharmacy_id()
      );
  end if;
end $$;

-- 4. Weekly Stock Publications table (never assume published simply because medicines exist).
create table if not exists public.stock_publications (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id uuid not null references public.pharmacies(id) on delete cascade,
  status text not null default 'unpublished'
    check (status in ('published', 'draft', 'overdue', 'unpublished')),
  frequency text not null default 'weekly'
    check (frequency in ('weekly', 'fortnightly', 'monthly')),
  last_published_at timestamptz,
  next_due_at timestamptz,
  published_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_stock_publications_pharmacy_created
  on public.stock_publications (pharmacy_id, created_at desc);

alter table public.stock_publications enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'stock_publications' and policyname = 'tenant stock_publications access'
  ) then
    create policy "tenant stock_publications access" on public.stock_publications
      for all using (
        public.current_role() = 'super_admin'
        or pharmacy_id = public.current_pharmacy_id()
      )
      with check (
        public.current_role() = 'super_admin'
        or pharmacy_id = public.current_pharmacy_id()
      );
  end if;
end $$;
