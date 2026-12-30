-- =============================================================================
-- PharmaComply: Complete `public.pharmacy_settings` columns for Website Management
-- Supersedes the incomplete ALTER TABLE block in 20261226_website_management.sql.
--
-- IMPORTANT:
-- - Review and apply MANUALLY in Supabase SQL Editor — NOT executed automatically.
-- - Strictly additive and idempotent (`ADD COLUMN IF NOT EXISTS`).
-- - Preserves ALL 13 existing columns and ALL existing rows untouched:
--   (id, pharmacy_id, announcement_text, show_stock_status, show_category_filters,
--    show_mrp_disclosure, show_hospital_price_disclosure, stock_update_frequency,
--    disclosure_mode_label, public_base_url, custom_domain, subdomain, theme,
--    created_at, updated_at)
-- - Does NOT rename, drop, or blindly alias `show_stock_status` or
--   `show_mrp_disclosure` because their exact public-website semantics live in
--   the separate `pharmacomply-health` repository.
-- - Does NOT modify authentication or existing RLS policies.
-- =============================================================================

-- 1. Pharmacy Information Display (`section = 'pharmacy_info'`) — 11 columns
alter table public.pharmacy_settings
  add column if not exists is_published boolean not null default false,
  add column if not exists visibility text not null default 'private',
  add column if not exists qr_headline text not null default '',
  add column if not exists show_license_info boolean not null default true,
  add column if not exists show_license_badge boolean not null default false,
  add column if not exists show_licence_holder boolean not null default false,
  add column if not exists show_licence_address boolean not null default false,
  add column if not exists show_pharmacist_info boolean not null default true,
  add column if not exists show_public_contact boolean not null default true,
  add column if not exists show_opening_hours boolean not null default true,
  add column if not exists show_map_link boolean not null default false;

-- 2. Medicine Stock Display (`section = 'stock_display'`) — 10 columns
alter table public.pharmacy_settings
  add column if not exists show_medicine_stock boolean not null default true,
  add column if not exists show_quantities boolean not null default false,
  add column if not exists show_medicine_brand_name boolean not null default false,
  add column if not exists show_medicine_generic_name boolean not null default false,
  add column if not exists show_medicine_manufacturer boolean not null default false,
  add column if not exists show_last_stock_update boolean not null default true,
  add column if not exists show_stock_publication_info boolean not null default true,
  add column if not exists show_ptr boolean not null default false,
  add column if not exists show_ptc boolean not null default false,
  add column if not exists show_mrp boolean not null default false;

-- 3. Restrict `visibility` to valid enum-like values (idempotent).
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.pharmacy_settings'::regclass
      and conname = 'pharmacy_settings_visibility_check'
  ) then
    alter table public.pharmacy_settings
      add constraint pharmacy_settings_visibility_check
      check (visibility in ('public', 'unlisted', 'private'));
  end if;
end $$;

-- 4. Reload PostgREST schema cache so the API recognizes all new columns immediately.
notify pgrst, 'reload schema';
