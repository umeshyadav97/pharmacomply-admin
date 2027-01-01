-- PharmaComply: Private Document Storage (`pharmacy-documents`) & Pharmacist Certificate Column
-- Internal record-keeping only. Documents stored here are NEVER publicly accessible.
-- Review and execute manually in Supabase SQL Editor.

-- 1. Create PRIVATE bucket `pharmacy-documents` (idempotent).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pharmacy-documents',
  'pharmacy-documents',
  false,
  5242880, -- 5 MB
  array['application/pdf', 'image/png', 'image/jpeg']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg'];

-- 2. Add missing `certificate_path` column to `public.pharmacists` (nullable, idempotent).
--    Note: `public.drug_licences.document_path` already exists and is reused directly.
alter table public.pharmacists
  add column if not exists certificate_path text;

-- 3. Strict tenant-isolated Storage RLS policies for `pharmacy-documents`.
--    Only authenticated `super_admin` or the owning `pharmacy_owner` matching folder prefix `{pharmacy_uuid}/...`
--    can SELECT, INSERT, UPDATE, or DELETE. Anonymous/public access is completely denied.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'pharmacy_documents_select_authorized'
  ) then
    create policy "pharmacy_documents_select_authorized"
      on storage.objects for select
      to authenticated
      using (
        bucket_id = 'pharmacy-documents'
        and (
          public.current_role() = 'super_admin'
          or (storage.foldername(name))[1] = public.current_pharmacy_id()::text
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'pharmacy_documents_insert_authorized'
  ) then
    create policy "pharmacy_documents_insert_authorized"
      on storage.objects for insert
      to authenticated
      with check (
        bucket_id = 'pharmacy-documents'
        and (
          public.current_role() = 'super_admin'
          or (storage.foldername(name))[1] = public.current_pharmacy_id()::text
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'pharmacy_documents_update_authorized'
  ) then
    create policy "pharmacy_documents_update_authorized"
      on storage.objects for update
      to authenticated
      using (
        bucket_id = 'pharmacy-documents'
        and (
          public.current_role() = 'super_admin'
          or (storage.foldername(name))[1] = public.current_pharmacy_id()::text
        )
      )
      with check (
        bucket_id = 'pharmacy-documents'
        and (
          public.current_role() = 'super_admin'
          or (storage.foldername(name))[1] = public.current_pharmacy_id()::text
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'pharmacy_documents_delete_authorized'
  ) then
    create policy "pharmacy_documents_delete_authorized"
      on storage.objects for delete
      to authenticated
      using (
        bucket_id = 'pharmacy-documents'
        and (
          public.current_role() = 'super_admin'
          or (storage.foldername(name))[1] = public.current_pharmacy_id()::text
        )
      );
  end if;
end $$;

-- 4. Refresh PostgREST schema cache so `pharmacists.certificate_path` is immediately available.
notify pgrst, 'reload schema';
