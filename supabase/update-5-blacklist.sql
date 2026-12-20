-- Update 5: applicant blacklist (IP address, Roblox username, Discord ID).
-- Run once in Supabase → SQL Editor (after update 4), then redeploy the
-- submit-application Edge Function with the new code.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Applicant IPs, kept apart so only admins and the site manager can see them.
create table public.application_ips (
  application_id bigint primary key references public.applications (id) on delete cascade,
  ip text not null
);
create index application_ips_ip_idx on public.application_ips (ip);

create table public.blacklist (
  id bigint generated always as identity primary key,
  ip text check (ip is null or length(ip) between 3 and 64),
  roblox_username text check (roblox_username is null or length(roblox_username) between 1 and 60),
  discord_id text check (discord_id is null or length(discord_id) between 1 and 40),
  note text not null default '',
  application_id bigint references public.applications (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (coalesce(ip, roblox_username, discord_id) is not null)
);

alter table public.applications add column blacklisted boolean not null default false;

alter table public.application_ips enable row level security;
alter table public.blacklist enable row level security;
create policy application_ips_select on public.application_ips for select to authenticated using (public.is_admin());
revoke all on public.application_ips, public.blacklist from anon, authenticated;
grant select on public.application_ips to authenticated;
-- Staff read the blacklist through list_blacklist() (hides IPs from readers)
-- and change it through add_to_blacklist(), remove_from_blacklist() and blacklist_application().

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Pull the Roblox username / Discord ID out of an application's answers.
create function public.answer_value(p_answers jsonb, p_field text) returns text
language sql immutable set search_path = '' as $$
  select nullif(trim(coalesce(
    (select a->>'answer' from jsonb_array_elements(p_answers) a where a->>'field' = p_field limit 1),
    (select a->>'answer' from jsonb_array_elements(p_answers) a
      where a->>'field' is null and case p_field
        when 'roblox_username' then a->>'question' ~* 'roblox username'
        when 'discord_id' then a->>'question' ~* 'discord (user )?id'
        else false end
      limit 1))), '')
$$;

create function public.norm(p text) returns text
language sql immutable set search_path = '' as $$ select nullif(lower(trim(both ' @' from coalesce(p, ''))), '') $$;

create function public.is_blacklisted(p_ip text, p_roblox text, p_discord_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blacklist b
    where (b.ip is not null and b.ip = trim(p_ip))
       or (b.roblox_username is not null and public.norm(b.roblox_username) = public.norm(p_roblox))
       or (b.discord_id is not null and public.norm(b.discord_id) = public.norm(p_discord_id)))
$$;
revoke execute on function public.is_blacklisted(text, text, text) from public, anon, authenticated;

-- When someone is added, deny their pending applications too.
create function public.apply_blacklist_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.applications a set status = 'denied', blacklisted = true
  where a.status = 'pending' and (
        (new.ip is not null and exists (select 1 from public.application_ips i where i.application_id = a.id and i.ip = new.ip))
     or (new.roblox_username is not null and public.norm(public.answer_value(a.answers, 'roblox_username')) = public.norm(new.roblox_username))
     or (new.discord_id is not null and public.norm(public.answer_value(a.answers, 'discord_id')) = public.norm(new.discord_id)));
  return new;
end $$;
create trigger blacklist_applied after insert on public.blacklist
for each row execute function public.apply_blacklist_entry();

-- ---------------------------------------------------------------------------
-- Staff functions
-- ---------------------------------------------------------------------------

create function public.list_blacklist()
returns table (id bigint, ip text, roblox_username text, discord_id text, note text, created_at timestamptz, added_by text, has_ip boolean)
language sql stable security definer set search_path = '' as $$
  select b.id, case when public.is_admin() then b.ip end, b.roblox_username, b.discord_id, b.note, b.created_at,
         s.username, b.ip is not null
  from public.blacklist b left join public.staff s on s.id = b.created_by
  where public.my_role() is not null
  order by b.created_at desc
$$;
revoke execute on function public.list_blacklist() from public, anon;
grant execute on function public.list_blacklist() to authenticated;

create function public.add_to_blacklist(p_ip text, p_roblox text, p_discord_id text, p_note text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if not public.is_admin() then raise exception 'Only admins can change the blacklist.'; end if;
  if coalesce(nullif(trim(p_ip), ''), nullif(trim(p_roblox), ''), nullif(trim(p_discord_id), '')) is null then
    raise exception 'Fill in at least one of IP address, Roblox username or Discord ID.';
  end if;
  insert into public.blacklist (ip, roblox_username, discord_id, note, created_by)
  values (nullif(trim(p_ip), ''), nullif(trim(both ' @' from p_roblox), ''), nullif(trim(p_discord_id), ''), coalesce(p_note, ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.add_to_blacklist(text, text, text, text) from public, anon;
grant execute on function public.add_to_blacklist(text, text, text, text) to authenticated;

create function public.remove_from_blacklist(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can change the blacklist.'; end if;
  delete from public.blacklist where id = p_id;
end $$;
revoke execute on function public.remove_from_blacklist(bigint) from public, anon;
grant execute on function public.remove_from_blacklist(bigint) to authenticated;

-- The Blacklist button on an application: adds the applicant's IP, Roblox
-- username and Discord ID, and denies the application.
create function public.blacklist_application(p_application_id bigint, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; v_ip text;
begin
  if not public.is_admin() then raise exception 'Only admins can blacklist applicants.'; end if;
  select * into a from public.applications where id = p_application_id;
  if not found then raise exception 'Application not found.'; end if;
  select ip into v_ip from public.application_ips where application_id = p_application_id;
  if coalesce(v_ip, public.answer_value(a.answers, 'roblox_username'), public.answer_value(a.answers, 'discord_id')) is null then
    raise exception 'This application has no IP address, Roblox username or Discord ID to blacklist.';
  end if;
  insert into public.blacklist (ip, roblox_username, discord_id, note, application_id, created_by)
  values (v_ip, public.answer_value(a.answers, 'roblox_username'), public.answer_value(a.answers, 'discord_id'),
          coalesce(p_note, ''), p_application_id, auth.uid());
  update public.applications set status = 'denied', blacklisted = true where id = p_application_id;
end $$;
revoke execute on function public.blacklist_application(bigint, text) from public, anon;
grant execute on function public.blacklist_application(bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Applications: record the IP, and quietly deny blacklisted applicants
-- ---------------------------------------------------------------------------
drop function public.submit_application(bigint, jsonb);

create function public.submit_application(p_listing_id bigint, p_answers jsonb, p_ip text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  i int;
  v_app_id bigint;
  v_blocked boolean;
begin
  if not exists (select 1 from public.listings where id = p_listing_id and status = 'open') then
    raise exception 'This job is not accepting applications.';
  end if;
  if exists (select 1 from public.listings where id = p_listing_id
             and closes_on is not null and (now() at time zone 'America/Denver')::date > closes_on) then
    raise exception 'Applications for this job have closed.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) = 0 then
    raise exception 'Your application is empty.';
  end if;
  if length(p_answers::text) > 60000 then
    raise exception 'Your application is too long.';
  end if;

  v_blocked := public.is_blacklisted(p_ip, public.answer_value(p_answers, 'roblox_username'), public.answer_value(p_answers, 'discord_id'));

  loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := 'PH-';
    for i in 0..7 loop
      if i = 4 then v_code := v_code || '-'; end if;
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.applications where tracking_code = v_code);
  end loop;

  insert into public.applications (listing_id, answers, tracking_code, status, blacklisted)
  values (p_listing_id, p_answers, v_code, case when v_blocked then 'denied' else 'pending' end, v_blocked)
  returning id into v_app_id;
  if nullif(trim(p_ip), '') is not null then
    insert into public.application_ips (application_id, ip) values (v_app_id, trim(p_ip));
  end if;
  return jsonb_build_object('code', v_code, 'blacklisted', v_blocked);
end $$;

revoke execute on function public.submit_application(bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_application(bigint, jsonb, text) to service_role;
