-- Update 11: "Currently online" bar on the staff pages.
-- Paste into the Supabase SQL Editor and click Run (once).

alter table public.staff add column if not exists last_seen timestamptz;

-- Called by the staff page about every 30 seconds while it is open.
-- p_online = false is sent on sign out, so you disappear right away.
create or replace function public.staff_heartbeat(p_online boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.staff
     set last_seen = case when p_online then now() else null end
   where id = auth.uid();
end $$;
revoke execute on function public.staff_heartbeat(boolean) from public, anon;
grant execute on function public.staff_heartbeat(boolean) to authenticated;

-- Staff can already read the staff table (names and pictures), so the
-- online list needs no new policy. The public and applicants cannot see it.
