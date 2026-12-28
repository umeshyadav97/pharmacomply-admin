-- Optional migration to support pharmacist contact details & registration validity date.
-- Review and apply manually in Supabase SQL Editor — NOT applied automatically.
-- No duplicate columns; existing pharmacist records remain intact.

alter table public.pharmacists
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists registration_valid_until date;

-- Reload PostgREST schema cache so the API recognizes the new columns immediately.
notify pgrst, 'reload schema';
