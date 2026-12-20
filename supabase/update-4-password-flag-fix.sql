-- Update 4: fix "still using temporary password" not clearing.
-- The flag is now cleared by the database itself whenever a staff member's
-- password changes, except when it was set by Reset password.

create or replace function public.reset_staff_password(p_user_id uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public._may_manage(p_user_id) then
    raise exception 'You are not allowed to change this account.';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Passwords must be at least 8 characters.';
  end if;
  perform set_config('pinehill.temp_password', 'on', true);
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user_id;
  perform set_config('pinehill.temp_password', 'off', true);
  update public.staff set must_change_password = true where id = p_user_id;
end $$;

create or replace function public.on_staff_password_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password
     and coalesce(current_setting('pinehill.temp_password', true), 'off') <> 'on' then
    update public.staff set must_change_password = false where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists staff_password_changed on auth.users;
create trigger staff_password_changed after update of encrypted_password on auth.users
for each row execute function public.on_staff_password_changed();

-- One-time fix for the account that already changed its password.
update public.staff set must_change_password = false where username = 'gettheyoyo';
