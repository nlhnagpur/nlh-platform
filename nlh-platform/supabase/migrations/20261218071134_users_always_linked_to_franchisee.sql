-- A franchise login (smf/cf/uf) must always point at its franchisee record. Three holes let that link go missing:
--  1. a profile row written without franchisee_id (or an upsert that blanks it) stayed unlinked;
--  2. the login screen's "self-heal" update was blocked by prevent_role_escalation, so it never repaired anything;
--  3. the service role (api/create-user.js) was also blocked by prevent_role_escalation on a link change.

-- (1) Fill / keep the link on every write. Runs after the guard triggers (alphabetical order), so it is not itself blocked by them.
create or replace function public.link_franchisee_on_user_write() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ids uuid[];
begin
  if NEW.role in ('smf','cf','uf') and NEW.franchisee_id is null then
    select array_agg(id) into v_ids from public.franchisees where lower(email) = lower(NEW.email);
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      NEW.franchisee_id := v_ids[1];                        -- exactly one franchisee has this email
    elsif TG_OP = 'UPDATE' and OLD.franchisee_id is not null then
      NEW.franchisee_id := OLD.franchisee_id;               -- never blank an existing link
    end if;
  end if;
  return NEW;
end $$;

drop trigger if exists trg_users_link_franchisee on public.users;
create trigger trg_users_link_franchisee before insert or update on public.users
  for each row execute function public.link_franchisee_on_user_write();

-- (2) What the login screen calls when a franchise login has no franchisee: a no-op update that the trigger above completes.
create or replace function public.link_my_franchisee() returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v uuid;
begin
  update public.users set franchisee_id = franchisee_id
   where lower(email) = lower(auth.jwt() ->> 'email') and franchisee_id is null and role in ('smf','cf','uf');
  select franchisee_id into v from public.users where lower(email) = lower(auth.jwt() ->> 'email') limit 1;
  return v;
end $$;
revoke all on function public.link_my_franchisee() from public;
grant execute on function public.link_my_franchisee() to authenticated;

-- (3) Service role / dashboard (no JWT user) is trusted, as users_guard_privileged_cols already does.
create or replace function public.prevent_role_escalation() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return NEW; end if;           -- service role / dashboard
  if not nlh_is_admin() then
    if NEW.role          is distinct from OLD.role          then raise exception 'Permission denied: cannot change role'; end if;
    if NEW.franchisee_id is distinct from OLD.franchisee_id then raise exception 'Permission denied: cannot change franchisee_id'; end if;
    if NEW.is_active     is distinct from OLD.is_active     then raise exception 'Permission denied: cannot change is_active'; end if;
  end if;
  return NEW;
end $$;
