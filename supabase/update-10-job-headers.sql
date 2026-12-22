-- Update 10: header photo for each job listing.
-- Run once in Supabase → SQL Editor (after update 9).

alter table public.listings add column header_image_path text;

-- Public bucket (job pages are public); only admins and the site manager can upload or delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-headers', 'job-headers', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "admins upload job headers" on storage.objects for insert to authenticated
  with check (bucket_id = 'job-headers' and public.is_admin());
create policy "admins update job headers" on storage.objects for update to authenticated
  using (bucket_id = 'job-headers' and public.is_admin());
create policy "admins delete job headers" on storage.objects for delete to authenticated
  using (bucket_id = 'job-headers' and public.is_admin());
create policy "anyone views job headers" on storage.objects for select to anon, authenticated
  using (bucket_id = 'job-headers');
