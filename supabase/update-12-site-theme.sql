-- Update 12: site-wide theme (Site manager → Site controls).
-- Paste into the Supabase SQL Editor and click Run (once).

create table public.site_theme (
  id smallint primary key default 1 check (id = 1),   -- always exactly one row
  theme text not null default 'default' check (theme in ('default', 'newyear2027')),
  updated_at timestamptz not null default now()
);
insert into public.site_theme (id) values (1);

create function public.touch_site_theme() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger site_theme_touch before update on public.site_theme
for each row execute function public.touch_site_theme();

-- Every visitor can read which theme is on. Only the site manager can change it.
alter table public.site_theme enable row level security;
create policy site_theme_select on public.site_theme for select to anon, authenticated
  using (true);
create policy site_theme_update on public.site_theme for update to authenticated
  using (public.my_role() = 'site_manager') with check (public.my_role() = 'site_manager');

revoke all on public.site_theme from anon, authenticated;
grant select on public.site_theme to anon, authenticated;
grant update (theme) on public.site_theme to authenticated;
