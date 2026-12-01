-- Receipts: the photo or PDF behind an expense, kept for taxes, and read by the
-- receipt-scan edge function to fill in the expense. Owner-only, like money_entries.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 15728640,
        array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "admins read receipts" on storage.objects;
create policy "admins read receipts" on storage.objects
  for select to authenticated using (bucket_id = 'receipts' and public.is_admin());
drop policy if exists "admins add receipts" on storage.objects;
create policy "admins add receipts" on storage.objects
  for insert to authenticated with check (bucket_id = 'receipts' and public.is_admin());
drop policy if exists "admins remove receipts" on storage.objects;
create policy "admins remove receipts" on storage.objects
  for delete to authenticated using (bucket_id = 'receipts' and public.is_admin());

-- Which receipt an expense came from (a path in the receipts bucket).
alter table public.money_entries
  add column if not exists receipt_path text check (receipt_path is null or char_length(receipt_path) <= 300);
