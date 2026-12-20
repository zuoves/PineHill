-- Update 6: show the blacklist reason to blacklisted applicants.
-- Run once in Supabase → SQL Editor (after update 5), then redeploy the
-- submit-application Edge Function with the new code.

-- Returns the reason of the newest matching blacklist entry ('' if it has none), or null if not blacklisted.
create function public.blacklist_reason(p_ip text, p_roblox text, p_discord_id text) returns text
language sql stable security definer set search_path = '' as $$
  select b.note from public.blacklist b
  where (b.ip is not null and b.ip = trim(p_ip))
     or (b.roblox_username is not null and public.norm(b.roblox_username) = public.norm(p_roblox))
     or (b.discord_id is not null and public.norm(b.discord_id) = public.norm(p_discord_id))
  order by b.created_at desc
  limit 1
$$;
revoke execute on function public.blacklist_reason(text, text, text) from public, anon, authenticated;

create or replace function public.submit_application(p_listing_id bigint, p_answers jsonb, p_ip text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  i int;
  v_app_id bigint;
  v_blocked boolean;
  v_reason text;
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

  v_reason := public.blacklist_reason(p_ip, public.answer_value(p_answers, 'roblox_username'), public.answer_value(p_answers, 'discord_id'));
  v_blocked := v_reason is not null;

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
  return jsonb_build_object('code', v_code, 'blacklisted', v_blocked, 'reason', nullif(v_reason, ''));
end $$;
