-- Update 8: Roblox clock-in machine.
-- Run once in Supabase → SQL Editor (after update 7), then deploy the clock-in Edge Function.

alter table public.roster_people add column roblox_username text check (roblox_username is null or roblox_username ~ '^[A-Za-z0-9_]{3,20}$');
alter table public.roster_people add column roblox_user_id bigint unique;
create unique index roster_people_roblox_username_idx on public.roster_people (lower(roblox_username));

-- Admins set someone's Roblox account from the roster editor.
create function public.set_roster_roblox(p_id bigint, p_username text, p_user_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner text;
begin
  if not public.is_admin() then raise exception 'Only admins can change the roster.'; end if;
  p_username := nullif(trim(p_username), '');
  if p_username is not null and p_username !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Roblox usernames are 3-20 letters, numbers or underscores.';
  end if;
  select name into v_owner from public.roster_people
  where id <> p_id and ((p_username is not null and lower(roblox_username) = lower(p_username))
                     or (p_user_id is not null and roblox_user_id = p_user_id));
  if found then raise exception 'That Roblox account already belongs to %.', v_owner; end if;
  update public.roster_people set roblox_username = p_username,
    -- Changing the username clears a remembered user ID unless a new one is given.
    roblox_user_id = coalesce(p_user_id, case when lower(roblox_username) is distinct from lower(p_username) then null else roblox_user_id end),
    updated_at = now()
  where id = p_id;
end $$;
revoke execute on function public.set_roster_roblox(bigint, text, bigint) from public, anon;
grant execute on function public.set_roster_roblox(bigint, text, bigint) to authenticated;

-- Called by the clock-in Edge Function when a player clicks the machine.
-- Returns status: clocked_in | already | no_operation | not_on_roster
create function public.clock_in(p_roblox_user_id bigint, p_roblox_username text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Denver')::date;
  v_op bigint;
  p record;
  v_tag text;
begin
  select id into v_op from public.operations where op_date = v_today order by id desc limit 1;
  if v_op is null then return jsonb_build_object('status', 'no_operation'); end if;

  -- Match by Roblox user ID first, then Roblox username, then a roster name equal to the username.
  select * into p from public.roster_people where roblox_user_id = p_roblox_user_id;
  if not found then
    select * into p from public.roster_people where lower(roblox_username) = lower(p_roblox_username);
    if not found and (select count(*) from public.roster_people
                      where lower(name) = lower(p_roblox_username) and roblox_username is null) = 1 then
      select * into p from public.roster_people where lower(name) = lower(p_roblox_username) and roblox_username is null;
    end if;
    if p.id is null then return jsonb_build_object('status', 'not_on_roster'); end if;
    -- Remember their Roblox account for next time.
    update public.roster_people set roblox_user_id = p_roblox_user_id,
      roblox_username = coalesce(roblox_username, p_roblox_username)
    where id = p.id and roblox_user_id is null;
  end if;

  v_tag := coalesce(p.nickname_tag, (select tag from public.roster_tags where person_id = p.id order by id limit 1));
  insert into public.attendance (operation_id, person_id) values (v_op, p.id) on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'already', 'name', p.name, 'tag', v_tag);
  end if;
  return jsonb_build_object('status', 'clocked_in', 'name', p.name, 'tag', v_tag);
end $$;
revoke execute on function public.clock_in(bigint, text) from public, anon, authenticated;
grant execute on function public.clock_in(bigint, text) to service_role;
