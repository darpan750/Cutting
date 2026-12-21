begin;

alter table public.members
  add column login_id text unique check (login_id ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
  add column created_by uuid;

-- Only the Auth admin API can set raw_app_meta_data. Never use raw_user_meta_data
-- for permissions. GoTrue can add app metadata in an UPDATE within the signup.
create function cutting_private.attach_book_login() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  info jsonb := new.raw_app_meta_data->'cutting_member';
  creator uuid := (info->>'creator')::uuid;
  username text := info->>'login_id';
begin
  if tg_op = 'UPDATE' and old.raw_app_meta_data ? 'cutting_member' then
    return new;
  end if;
  if username is null or new.email is distinct from (username || '@users.cuttingbook.invalid')
      or coalesce(info->>'role','') not in ('staff','viewer') then
    raise exception 'Invalid cutting membership';
  end if;
  perform 1 from public.members
    where user_id = creator and active and role = 'admin' for share;
  if not found then
    raise exception 'Active admin required' using errcode = '42501';
  end if;
  update public.book_settings set revision = revision + 1 where id;
  insert into public.members(user_id, login_id, display_name, role, created_by)
    values(new.id, username, trim(info->>'display_name'), (info->>'role')::public.book_role, creator);
  return new;
end $$;

revoke execute on function cutting_private.attach_book_login() from public, anon, authenticated;
create trigger attach_book_login after insert or update of raw_app_meta_data on auth.users
  for each row when (new.raw_app_meta_data ? 'cutting_member')
  execute function cutting_private.attach_book_login();

commit;
