-- Pine Hill Resorts careers: database setup for Supabase.
-- Paste this whole file into Supabase → SQL Editor → New query, and press Run.
-- Then run the bootstrap line at the bottom (with your own username and password).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create type public.staff_role as enum ('site_manager', 'admin', 'reader');

create table public.staff (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  role public.staff_role not null,
  created_at timestamptz not null default now()
);

create table public.listings (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 120),
  summary text not null default '',
  description text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  -- Application form: [{ "title", "description", "questions": [{ "id", "label", "help", "type": "short"|"long"|"choice", "options": [...], "required" }] }]
  sections jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array'),
  after_submit text not null default '',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.listing_readers (
  listing_id bigint not null references public.listings (id) on delete cascade,
  user_id uuid not null references public.staff (id) on delete cascade,
  primary key (listing_id, user_id)
);

create table public.applications (
  id bigint generated always as identity primary key,
  listing_id bigint not null references public.listings (id) on delete cascade,
  -- Snapshot of the questions and answers: [{ "section", "question", "answer" }]
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'denied')),
  tracking_code text not null unique,
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz
);

create index applications_listing_idx on public.applications (listing_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function public.my_role() returns public.staff_role
language sql stable security definer set search_path = '' as $$
  select role from public.staff where id = auth.uid()
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() in ('site_manager', 'admin'), false)
$$;

create function public.can_review(p_listing_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.listing_readers r
                 join public.staff s on s.id = r.user_id
                 where r.listing_id = p_listing_id and r.user_id = auth.uid() and s.role = 'reader')
$$;

create function public.touch_listing() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger listings_touch before update on public.listings
for each row execute function public.touch_listing();

create function public.stamp_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end $$;

create trigger applications_stamp before update on public.applications
for each row execute function public.stamp_review();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.staff enable row level security;
alter table public.listings enable row level security;
alter table public.listing_readers enable row level security;
alter table public.applications enable row level security;

-- Staff: you see yourself; admins and the site manager see everyone.
-- Accounts are only created/removed through the functions further down.
create policy staff_select on public.staff for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- Listings: anyone sees open ones; staff see the ones they can review; admins see all.
create policy listings_select on public.listings for select to anon, authenticated
  using (status = 'open' or public.can_review(id));
create policy listings_insert on public.listings for insert to authenticated
  with check (public.is_admin());
create policy listings_update on public.listings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy listings_delete on public.listings for delete to authenticated
  using (public.my_role() = 'site_manager');

-- Reader assignments: admins manage them; readers see their own.
create policy readers_select on public.listing_readers for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy readers_insert on public.listing_readers for insert to authenticated
  with check (public.is_admin());
create policy readers_delete on public.listing_readers for delete to authenticated
  using (public.is_admin());

-- Applications: submitted only through submit_application(); reviewers see and
-- accept/deny them; only admins and the site manager delete them.
create policy applications_select on public.applications for select to authenticated
  using (public.can_review(listing_id));
create policy applications_update on public.applications for update to authenticated
  using (public.can_review(listing_id)) with check (public.can_review(listing_id));
create policy applications_delete on public.applications for delete to authenticated
  using (public.is_admin());

-- Table permissions (row level security above decides which rows).
revoke all on public.staff, public.listings, public.listing_readers, public.applications from anon, authenticated;
grant select on public.listings to anon, authenticated;
grant insert, update, delete on public.listings to authenticated;
grant select, insert, delete on public.listing_readers to authenticated;
grant select on public.staff to authenticated;
grant select, delete on public.applications to authenticated;
-- Reviewers may only change an application's status, nothing else.
grant update (status) on public.applications to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ---------------------------------------------------------------------------
-- Public functions: apply and check status (no sign-in needed)
-- ---------------------------------------------------------------------------

create function public.submit_application(p_listing_id bigint, p_answers jsonb)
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

create function public.check_application(p_code text)
returns table (job_title text, status text, submitted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.title, a.status, a.created_at
  from public.applications a join public.listings l on l.id = a.listing_id
  where a.tracking_code = upper(trim(p_code))
$$;

-- ---------------------------------------------------------------------------
-- Staff account functions
-- Staff sign in with a username; behind the scenes it is stored as
-- <username>@pinehill.example.com (no emails are ever sent).
-- ---------------------------------------------------------------------------

create function public._create_auth_user(p_username text, p_password text, p_role public.staff_role)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_name text := lower(trim(p_username));
  v_email text := v_name || '@pinehill.example.com';
begin
  if v_name !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Usernames must be 3-20 letters, numbers or underscores.';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Passwords must be at least 8 characters.';
  end if;
  if exists (select 1 from public.staff where username = v_name)
     or exists (select 1 from auth.users where email = v_email) then
    raise exception 'That username is already taken.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('username', v_name),
    now(), now(), '', '', '', ''
  );

  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, 'email',
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          now(), now(), now());

  insert into public.staff (id, username, role) values (v_id, v_name, p_role);
  return v_id;
end $$;

revoke execute on function public._create_auth_user(text, text, public.staff_role) from public, anon, authenticated;

create function public.create_staff_account(p_username text, p_password text, p_role public.staff_role)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me public.staff_role := public.my_role();
begin
  if p_role = 'site_manager' then
    raise exception 'There can only be one site manager.';
  elsif p_role = 'admin' and v_me is distinct from 'site_manager' then
    raise exception 'Only the site manager can create admin accounts.';
  elsif p_role = 'reader' and not public.is_admin() then
    raise exception 'Only admins can create application reader accounts.';
  end if;
  return public._create_auth_user(p_username, p_password, p_role);
end $$;

create function public._may_manage(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case (select role from public.staff where id = p_user_id)
    when 'admin' then public.my_role() = 'site_manager'
    when 'reader' then public.is_admin()
    else false
  end
$$;

create function public.delete_staff_account(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public._may_manage(p_user_id) then
    raise exception 'You are not allowed to remove this account.';
  end if;
  delete from auth.users where id = p_user_id;
end $$;

create function public.reset_staff_password(p_user_id uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public._may_manage(p_user_id) then
    raise exception 'You are not allowed to change this account.';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Passwords must be at least 8 characters.';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user_id;
end $$;

-- Run once from the SQL editor to create the site manager account.
create function public.bootstrap_site_manager(p_username text, p_password text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.staff where role = 'site_manager') then
    raise exception 'A site manager already exists.';
  end if;
  return public._create_auth_user(p_username, p_password, 'site_manager');
end $$;

revoke execute on function public.bootstrap_site_manager(text, text) from public, anon, authenticated;
revoke execute on function public.create_staff_account(text, text, public.staff_role) from public, anon;
revoke execute on function public.delete_staff_account(uuid) from public, anon;
revoke execute on function public.reset_staff_password(uuid, text) from public, anon;
revoke execute on function public._may_manage(uuid) from public, anon;
grant execute on function public.create_staff_account(text, text, public.staff_role) to authenticated;
grant execute on function public.delete_staff_account(uuid) to authenticated;
grant execute on function public.reset_staff_password(uuid, text) to authenticated;
grant execute on function public.submit_application(bigint, jsonb) to anon, authenticated;
grant execute on function public.check_application(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- First listing: Ski Patrol
-- ---------------------------------------------------------------------------

insert into public.listings (title, summary, description, sections, after_submit) values (
  'Ski Patroller',
  'Respond to medical emergencies on the mountain, perform rescues and keep guests safe.',
  $d$Ski Patrol consists of trained staff whose primary responsibility is responding to medical emergencies on the mountain and performing rescues. Patrollers are assigned to designated areas where they monitor terrain, identify and correct unsafe conditions or behavior, assist guests in distress, and help maintain a safe environment for all mountain users. Patrollers are also expected to attend in-game operations.

Process of becoming a Patroller:
1. Be hired through the application process
2. Complete 1 hour of training (training videos only)
3. Pass two multiple choice tests

Requirements:
• Comfortably using voice chat in Discord
• Have access to a computer for in-game operations, trainings, and other computer-required events, and be able to run the game without issue
• Be able to fluently speak and type in English
• Be at least 15 years old
• In a time zone that is American (not European)

If you are unable to use voice chat, are under the age of 15, do not have access to a computer, are unable to attend operations from 6:00 PM–9:00 PM MST, or do not meet the requirements listed above, you are not eligible to apply.

Former staff members will not be rehired. Please do not apply, as your application will not be considered.

Do not apply if you are unable to attend operations during the required time. Applicants in GMT time zones are not eligible due to scheduling requirements, even if you are able to make the operations.

Do not use AI tools, such as ChatGPT, to create your application. Doing so will result in you being blacklisted from future hiring.$d$,
  $j$[
    {
      "title": "Basic Information",
      "description": "Please answer these truthfully. All information in this application will not be shared outside of the supervision department and will be deleted after 60 days.",
      "questions": [
        {"id": "roblox", "label": "What is your Roblox username?", "type": "short", "required": true},
        {"id": "discord", "label": "What is your Discord username?", "type": "short", "required": true},
        {"id": "ops_time", "label": "Are you able to attend operations from 6-9 PM MST on weekends?", "type": "choice", "required": true,
         "options": ["Yes, I am within a timezone that will let me attend 6-9pm MST.", "I am in a European/in GMT time zone"]},
        {"id": "voice", "label": "Do you feel comfortable speaking in a voice chat?", "type": "choice", "required": true, "options": ["Yes", "No"]},
        {"id": "age", "label": "How old are you? (This info will not affect your hiring consideration)", "type": "short", "required": true},
        {"id": "age_group", "label": "What age group on Roblox are you in?", "type": "choice", "required": true,
         "options": ["Under 9", "9 to 12", "13 to 15", "16 to 17", "18 to 20", "21+"]}
      ]
    },
    {
      "title": "Application Questions",
      "description": "Please answer in 3-4 full sentences or you may not be accepted. If you do not have anything to write for the section, put N/A. This will NOT affect the outcome of your application.",
      "questions": [
        {"id": "experience", "label": "What experience do you have related to the Roblox roleplay ro-industry? (Example: FD, PD, hotels, ro-medicine, etc)", "type": "long", "required": true},
        {"id": "training", "label": "Do you have any formal training such as medical training or related to Ski Patrolling in real life?", "type": "long", "required": false},
        {"id": "fit", "label": "Why are you the right fit for Pine Hill? Why should we hire you in particular as a patroller?", "type": "long", "required": true}
      ]
    },
    {
      "title": "Scenario Section",
      "description": "Please answer these with 3-4 sentences with grammar with every step included. If you do not know, try your best on what you'd do. Do not google for answers.\n\nYou are NOT being tested on your medical knowledge. This section is to give us a better idea of your thought process.",
      "questions": [
        {"id": "scenario_fall", "label": "You respond to a call of an inexperienced skier that flew off of the top of the large rocks of the backside of Centennial, falling around 65 feet. He has a broken right arm. What do you do?", "type": "long", "required": true},
        {"id": "scenario_rocks", "label": "As you're skiing during the day, you discover a bunch of large sharp rocks with a broken branch crossing the back trail. What do you do?", "type": "long", "required": true}
      ]
    },
    {
      "title": "Completion",
      "description": "You will be notified if you pass via a ping in the announcements channel. Unless stated otherwise, there is no confirmed closing date. If you're not contacted, you are to assume you failed and may try again when applications reopen.",
      "questions": [
        {"id": "found", "label": "How did you find Pine Hill?", "type": "short", "required": true}
      ]
    }
  ]$j$::jsonb,
  'Keep your tracking code. You can use it on the Application Status page to see whether you were accepted.'
);

-- ---------------------------------------------------------------------------
-- LAST STEP: create your site manager account. Change the username and
-- password below, then select just this line and press Run.
-- ---------------------------------------------------------------------------
-- select public.bootstrap_site_manager('your_username', 'your-strong-password');
