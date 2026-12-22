-- Update 9: Discord DMs to applicants when they're accepted or denied.
-- Run once in Supabase → SQL Editor (after update 8), then redeploy the
-- discord-nickname Edge Function with the new code.

alter table public.applications add column dm_status text check (dm_status in ('sent', 'failed'));
alter table public.applications add column dm_for text;          -- which decision the last DM was about
alter table public.applications add column dm_error text;
alter table public.applications add column dm_sent_at timestamptz;

-- Admin-editable DM messages. {job} = job title, {roblox} = their Roblox username.
create table public.site_settings (
  key text primary key,
  value text not null,
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
create policy site_settings_select on public.site_settings for select to authenticated using (public.my_role() is not null);
create policy site_settings_insert on public.site_settings for insert to authenticated with check (public.is_admin());
create policy site_settings_update on public.site_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.site_settings from anon, authenticated;
grant select, insert, update on public.site_settings to authenticated;

insert into public.site_settings (key, value) values
  ('dm_accepted', E'🎉 **Congratulations!** Your application for **{job}** at Pine Hill Resorts has been **accepted**.\nKeep an eye on the announcements channel for your next steps.'),
  ('dm_denied', E'Thank you for applying for **{job}** at Pine Hill Resorts.\nUnfortunately, your application was **not accepted** this time. You''re welcome to apply again when applications reopen.')
on conflict (key) do nothing;
