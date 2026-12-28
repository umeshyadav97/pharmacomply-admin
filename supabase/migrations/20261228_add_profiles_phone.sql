-- PharmaComply migration: add optional owner phone number to public.profiles.
-- Safe, non-destructive, preserves all existing pharmacy and profile records.
-- Never store passwords in public.profiles or any application table.

alter table public.profiles
  add column if not exists phone text;
