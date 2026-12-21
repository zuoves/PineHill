-- Update 7: radio roster and operation attendance.
-- Run once in Supabase → SQL Editor (after update 6). Then run roster-import.sql
-- once to load the starting roster.

-- ---------------------------------------------------------------------------
-- Roster (staff members in Discord/Roblox; they do not need website logins)
-- ---------------------------------------------------------------------------
create table public.roster_people (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) between 1 and 40),
  discord_id text unique check (discord_id is null or discord_id ~ '^[0-9]{15,21}$'),
  nickname_tag text,                 -- which of their tags goes in their Discord nickname
  original_nick text,                -- their nickname before the bot changed it (null = none)
  original_captured boolean not null default false,
  sync_status text not null default 'never' check (sync_status in ('never', 'ok', 'error', 'reset')),
  sync_error text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.roster_tags (
  id bigint generated always as identity primary key,
  person_id bigint not null references public.roster_people (id) on delete cascade,
  tag text not null unique check (tag ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' and length(tag) <= 16),
  rank text not null default ''
);
create index roster_tags_person_idx on public.roster_tags (person_id);

-- ---------------------------------------------------------------------------
-- Operations and attendance
-- ---------------------------------------------------------------------------
create table public.operations (
  id bigint generated always as identity primary key,
  op_date date not null,
  host_id bigint references public.roster_people (id) on delete set null,
  notes text not null default '',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index operations_date_idx on public.operations (op_date desc);

create table public.attendance (
  operation_id bigint not null references public.operations (id) on delete cascade,
  person_id bigint not null references public.roster_people (id) on delete cascade,
  primary key (operation_id, person_id)
);
create index attendance_person_idx on public.attendance (person_id);

-- ---------------------------------------------------------------------------
-- Permissions: every signed-in staff member can view; admins and the site
-- manager manage the roster; readers, admins and the site manager log attendance.
-- ---------------------------------------------------------------------------
alter table public.roster_people enable row level security;
alter table public.roster_tags enable row level security;
alter table public.operations enable row level security;
alter table public.attendance enable row level security;

create policy roster_people_select on public.roster_people for select to authenticated using (public.my_role() is not null);
create policy roster_tags_select on public.roster_tags for select to authenticated using (public.my_role() is not null);
create policy operations_select on public.operations for select to authenticated using (public.my_role() is not null);
create policy attendance_select on public.attendance for select to authenticated using (public.my_role() is not null);
create policy operations_delete on public.operations for delete to authenticated using (public.is_admin());

revoke all on public.roster_people, public.roster_tags, public.operations, public.attendance from anon, authenticated;
grant select on public.roster_people, public.roster_tags, public.operations, public.attendance to authenticated;
grant delete on public.operations to authenticated;

-- Save a person and their tags in one go (admins only). p_tags: [{"tag": "S-2", "rank": "Ski Patrol Supervisor"}, ...]
create function public.save_roster_person(p_id bigint, p_name text, p_discord_id text, p_tags jsonb, p_nickname_tag text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint := p_id;
  t jsonb;
  v_tag text;
  v_owner text;
begin
  if not public.is_admin() then raise exception 'Only admins can change the roster.'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter a name.'; end if;
  if jsonb_typeof(coalesce(p_tags, '[]'::jsonb)) <> 'array' then raise exception 'Bad tags.'; end if;
  if nullif(trim(p_discord_id), '') is not null and trim(p_discord_id) !~ '^[0-9]{15,21}$' then
    raise exception 'Discord IDs are 15-21 digit numbers.';
  end if;
  if nullif(trim(p_discord_id), '') is not null then
    select name into v_owner from public.roster_people
    where discord_id = trim(p_discord_id) and id is distinct from v_id;
    if found then raise exception 'That Discord ID already belongs to %.', v_owner; end if;
  end if;

  if v_id is null then
    insert into public.roster_people (name, discord_id) values (trim(p_name), nullif(trim(p_discord_id), ''))
    returning id into v_id;
  else
    update public.roster_people set
      original_captured = case when discord_id is distinct from nullif(trim(p_discord_id), '') then false else original_captured end,
      original_nick = case when discord_id is distinct from nullif(trim(p_discord_id), '') then null else original_nick end,
      sync_status = case when discord_id is distinct from nullif(trim(p_discord_id), '') then 'never' else sync_status end,
      name = trim(p_name), discord_id = nullif(trim(p_discord_id), ''), updated_at = now()
    where id = v_id;
    if not found then raise exception 'Person not found.'; end if;
  end if;

  delete from public.roster_tags where person_id = v_id;
  for t in select * from jsonb_array_elements(coalesce(p_tags, '[]'::jsonb)) loop
    v_tag := upper(regexp_replace(trim(coalesce(t->>'tag', '')), '\s*-\s*|\s+', '-', 'g'));
    continue when v_tag = '';
    select p.name into v_owner from public.roster_tags rt join public.roster_people p on p.id = rt.person_id where rt.tag = v_tag;
    if found then raise exception 'Radio tag % is already used by %.', v_tag, v_owner; end if;
    insert into public.roster_tags (person_id, tag, rank) values (v_id, v_tag, trim(coalesce(t->>'rank', '')));
  end loop;

  update public.roster_people set nickname_tag = coalesce(
      (select tag from public.roster_tags where person_id = v_id and tag = upper(trim(coalesce(p_nickname_tag, '')))),
      (select tag from public.roster_tags where person_id = v_id order by id limit 1))
  where id = v_id;
  return v_id;
end $$;
revoke execute on function public.save_roster_person(bigint, text, text, jsonb, text) from public, anon;
grant execute on function public.save_roster_person(bigint, text, text, jsonb, text) to authenticated;

create function public.delete_roster_person(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can change the roster.'; end if;
  delete from public.roster_people where id = p_id;
end $$;
revoke execute on function public.delete_roster_person(bigint) from public, anon;
grant execute on function public.delete_roster_person(bigint) to authenticated;

-- Log or edit an operation (readers, admins and the site manager).
create function public.save_operation(p_id bigint, p_date date, p_host_id bigint, p_notes text, p_people bigint[])
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint := p_id;
begin
  if public.my_role() is null then raise exception 'Only staff can log attendance.'; end if;
  if p_date is null then raise exception 'Pick the date of the operation.'; end if;
  if v_id is null then
    insert into public.operations (op_date, host_id, notes, created_by)
    values (p_date, p_host_id, coalesce(p_notes, ''), auth.uid()) returning id into v_id;
  else
    update public.operations set op_date = p_date, host_id = p_host_id, notes = coalesce(p_notes, ''), updated_at = now()
    where id = v_id;
    if not found then raise exception 'Operation not found.'; end if;
  end if;
  delete from public.attendance where operation_id = v_id;
  insert into public.attendance (operation_id, person_id)
  select v_id, x from unnest(coalesce(p_people, '{}')) as x
  where exists (select 1 from public.roster_people where id = x)
  on conflict do nothing;
  return v_id;
end $$;
revoke execute on function public.save_operation(bigint, date, bigint, text, bigint[]) from public, anon;
grant execute on function public.save_operation(bigint, date, bigint, text, bigint[]) to authenticated;
