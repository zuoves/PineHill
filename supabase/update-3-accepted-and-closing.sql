-- Update 3: application closing dates, and tagging of the Roblox/Discord questions
-- so accepted applicants can be listed. Run once in Supabase → SQL Editor (after update 2).

-- ---------------------------------------------------------------------------
-- Closing dates (applications close at 11:59 PM Mountain Time on that day)
-- ---------------------------------------------------------------------------
alter table public.listings add column closes_on date;

create or replace function public.submit_application(p_listing_id bigint, p_answers jsonb)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  i int;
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

  loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := 'PH-';
    for i in 0..7 loop
      if i = 4 then v_code := v_code || '-'; end if;
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.applications where tracking_code = v_code);
  end loop;

  insert into public.applications (listing_id, answers, tracking_code)
  values (p_listing_id, p_answers, v_code);
  return v_code;
end $$;

update public.listings set closes_on = '2026-12-27' where title = 'Lift Operator';
update public.listings set closes_on = '2026-12-31' where title = 'Ski Patroller';

-- ---------------------------------------------------------------------------
-- Tag questions: "field" marks the Roblox username, Discord username and Discord ID questions
-- ---------------------------------------------------------------------------
update public.listings l set sections = (
  select coalesce(jsonb_agg(
    case when sec ? 'questions' then jsonb_set(sec, '{questions}', coalesce((
      select jsonb_agg(case
          when l.title in ('Ski Patroller', 'Lift Operator') and q->>'id' = 'roblox' then q || '{"field": "roblox_username"}'
          when l.title in ('Ski Patroller', 'Lift Operator') and q->>'id' = 'discord' then q || '{"field": "discord_username"}'
          when l.title in ('Ski Patroller', 'Lift Operator') and q->>'id' = 'discord_id' then q || '{"field": "discord_id"}'
          else q end order by qo)
      from jsonb_array_elements(sec->'questions') with ordinality as x(q, qo)), '[]'::jsonb))
    else sec end order by so), '[]'::jsonb)
  from jsonb_array_elements(l.sections) with ordinality as y(sec, so))
where l.title in ('Ski Patroller', 'Lift Operator');

-- Ski Patroller was missing the Discord ID question: add it after the Discord username.
update public.listings set sections = jsonb_insert(sections, '{0,questions,2}', $q$
  {"id": "discord_id", "field": "discord_id", "label": "What is your Discord User ID (Discord ID)?", "type": "short", "required": true,
   "help": "This is NOT your username. You can get your Discord ID by right clicking on your username in chat and clicking \"Copy User ID\" at the bottom. 820960439465803787 is an example of what a Discord ID looks like."}
$q$::jsonb)
where title = 'Ski Patroller' and not sections::text like '%"discord_id"%';

-- Lift Operator was missing the Discord username question: add it before the Discord ID.
update public.listings set sections = jsonb_insert(sections, '{0,questions,2}', $q$
  {"id": "discord", "field": "discord_username", "label": "What is your Discord username?", "type": "short", "required": true}
$q$::jsonb)
where title = 'Lift Operator' and not sections::text like '%"discord_username"%';
