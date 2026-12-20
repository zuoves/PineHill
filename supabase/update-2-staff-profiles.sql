-- Update 2: staff profile pictures, forced password change, checkbox questions, Lift Operator listing.
-- Run once in Supabase → SQL Editor (after setup.sql).

-- ---------------------------------------------------------------------------
-- Forced password change
-- ---------------------------------------------------------------------------
alter table public.staff add column must_change_password boolean not null default true;
alter table public.staff add column avatar_path text;
-- Existing site manager chose their own password; everyone else must change theirs.
update public.staff set must_change_password = (role <> 'site_manager');

create or replace function public.bootstrap_site_manager(p_username text, p_password text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if exists (select 1 from public.staff where role = 'site_manager') then
    raise exception 'A site manager already exists.';
  end if;
  v_id := public._create_auth_user(p_username, p_password, 'site_manager');
  update public.staff set must_change_password = false where id = v_id;
  return v_id;
end $$;
revoke execute on function public.bootstrap_site_manager(text, text) from public, anon, authenticated;

-- Resetting someone's password gives them a new temporary password they must change.
create or replace function public.reset_staff_password(p_user_id uuid, p_password text) returns void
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
  update public.staff set must_change_password = true where id = p_user_id;
end $$;

-- The site manager can reset admins and readers; admins can reset readers.
create or replace function public._may_manage(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is distinct from auth.uid() and case (select role from public.staff where id = p_user_id)
    when 'admin' then public.my_role() = 'site_manager'
    when 'reader' then public.is_admin()
    else false
  end
$$;

-- Called by the site right after a staff member sets their own new password.
create function public.mark_password_changed() returns void
language sql security definer set search_path = '' as $$
  update public.staff set must_change_password = false where id = auth.uid()
$$;
revoke execute on function public.mark_password_changed() from public, anon;
grant execute on function public.mark_password_changed() to authenticated;

-- ---------------------------------------------------------------------------
-- Profile pictures (private bucket: only signed-in staff can see them)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "staff view avatars" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and exists (select 1 from public.staff where id = auth.uid()));
create policy "staff upload own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
              and exists (select 1 from public.staff where id = auth.uid()));
create policy "staff update own avatar" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "staff delete own avatar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create function public.set_my_avatar(p_path text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_path is not null and split_part(p_path, '/', 1) <> auth.uid()::text then
    raise exception 'Invalid picture path.';
  end if;
  update public.staff set avatar_path = p_path where id = auth.uid();
end $$;
revoke execute on function public.set_my_avatar(text) from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;

-- Readers can see the names and pictures of other staff too (for the team list).
drop policy staff_select on public.staff;
create policy staff_select on public.staff for select to authenticated
  using (public.my_role() is not null);

-- ---------------------------------------------------------------------------
-- Lift Operator listing
-- ---------------------------------------------------------------------------
insert into public.listings (title, summary, description, sections, after_submit) values (
  'Lift Operator',
  'Keep lift machinery running and safe, and help guests have a great time on-mountain.',
  $d$Lift operators are staff whose primary responsibility is keeping lift machinery running and safe for Pine Hill guests. Assigned to a specific lift, operators use lift controls and their own people skills to improve everyone's experience on-mountain. They also help with maintenance activities when necessary.

When answering long-form (i.e. open-ended) questions, answer in full sentences and aim to write more than 3 sentences per answer. We want these sentences to be meaningful!

Do NOT apply if:
• You are under 15
• You cannot communicate (with mic) in voice chat
• You do not own a PC (Windows or Mac)
• You cannot speak fluent English

Role responsibilities and skills required:
• Able to quickly respond to any events that occur such as a lift breakdown or an injury at a lift
• Commitment to attendance
• Positive, outgoing attitude
• Excellent interpersonal skills
• Teamwork and collaboration skills
• Able to interact professionally with guests and staff
• Able to quickly become familiar and well-oriented to Pine Hill lifts
• Basic knowledge of mountain operations and chair lifts
• Strong willingness to develop one's skill set and participate in continuing education activities

You must be able to attend operations regularly!

The use of AI is forbidden. Your application will be denied. You have been warned!$d$,
  $j$[
    {
      "title": "Basic Information",
      "description": "",
      "questions": [
        {"id": "roblox", "label": "What is your Roblox username? EX: BoldnBrash", "type": "short", "required": true,
         "help": "Your display name is not your username! Your username appears next to the \"@\" symbol on your profile page. If you are unable to provide your Roblox username, your application will be denied!"},
        {"id": "roblox_link", "label": "Please provide the link to your Roblox profile.", "type": "short", "required": true,
         "help": "RainyAlwaysDAB4 is not a profile link! https://www.roblox.com/users/1515725693/profile is an example of a Roblox profile link. If you are unable to provide a link to your Roblox profile, your application will be denied!"},
        {"id": "discord_id", "label": "What is your Discord User ID (Discord ID)?", "type": "short", "required": true,
         "help": "Solocup666 is NOT your Discord ID. You can get your Discord ID by right clicking on your username in chat and clicking \"Copy User ID\" at the bottom. 820960439465803787 is an example of what a Discord ID looks like. If you are unable to provide your User ID, your application will be denied!"},
        {"id": "timezone", "label": "What time zone are you in?", "type": "choice", "required": true,
         "options": ["Pacific Time (PST)", "Mountain Time (MST)", "Central Time (CST)", "Eastern Time (EST)", "British Time (BST)", "European Central Time (+1)", "Australian Eastern Time (AEST)", "Other"]},
        {"id": "age", "label": "How old are you?", "type": "short", "required": true}
      ]
    },
    {
      "title": "Employment-specific Questions",
      "description": "",
      "questions": [
        {"id": "vc_join", "label": "Are you able to join voice chat on Discord?", "type": "choice", "required": true, "options": ["Yes", "No"]},
        {"id": "vc_speak", "label": "Are you able to speak in voice chat on Discord?", "type": "choice", "required": true, "options": ["Yes", "No"]},
        {"id": "device", "label": "What type of device do you primarily play on (multiple answers are fine)?", "type": "multi", "required": true,
         "options": ["PC (Windows)", "PC (macOS)", "PC (Linux)", "Chromebook", "iPhone, iPad, or any touch device"]},
        {"id": "ops_time", "label": "Are you able to attend operations during the weekend from 5-8 PM MST? Please understand that failure to attend operations is cause for dismissal!", "type": "choice", "required": true,
         "help": "If you are European or Australian and applying, please make sure you can make these times!", "options": ["Yes", "No"]}
      ]
    },
    {
      "title": "Long-Form Questions & Scenarios",
      "description": "Please answer in full sentences, at least three per answer. We want to see that you took your time and thought out your answers carefully!\n\nThere are no wrong answers!",
      "questions": [
        {"id": "traits", "label": "In your own words (do not repeat the job description above!), what are the most important characteristics of a good lift operator?", "type": "long", "required": true},
        {"id": "breakdown", "label": "As you're on shift, your lift breaks down in the middle of the day. Skiers are stranded on the lift and the skiers in line are getting frustrated. What would you do? Describe every step.", "type": "long", "required": true},
        {"id": "stress", "label": "What is your approach to handling stressful and/or difficult situations? Support your answer with an example, if possible.", "type": "long", "required": true},
        {"id": "experience", "label": "Do you have any real-life lift operations or mountain operations experience? If so, please tell us about it!", "type": "long", "required": true},
        {"id": "fit", "label": "Why are you the right fit for Pine Hill? Why should we hire you in particular as a lift operator?", "type": "long", "required": true},
        {"id": "teamwork", "label": "An important part of the role is working in teams (with other lift ops and staff). What strategies do you use to work effectively in teams? An example would be appreciated!", "type": "long", "required": true},
        {"id": "trouble", "label": "While you're on shift, a skier in-game approaches your work area (the lift) and begins causing trouble. Even after asking them to stop, they keep causing trouble! What would you do?", "type": "long", "required": true}
      ]
    }
  ]$j$::jsonb,
  'Keep your tracking code. You can use it on the Application Status page to see whether you were accepted.'
);
