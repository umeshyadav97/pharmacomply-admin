-- PharmaComply: Add Store Photograph column for Pharmacy Settings -> Images
-- Reuses existing `public.pharmacies.logo_path` for Pharmacy Logo.
-- Adds nullable `public.pharmacies.store_photo_path` for Store Photograph ({pharmacy_uuid}/store/store-photo.webp).
-- Review and execute manually in Supabase SQL Editor.

alter table public.pharmacies
  add column if not exists store_photo_path text;

-- Note: After running this migration, also expose `store_photo_path` inside your
-- `public.public_pharmacy_profiles` view definition (preserving its existing WHERE clause
-- and security_invoker setting) if you want the public website to read it later.

notify pgrst, 'reload schema';
