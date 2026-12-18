-- The service role / dashboard (no JWT user) is trusted here too, like users_guard_privileged_cols and prevent_role_escalation:
-- api/create-user.js must be able to repair a profile row (e.g. link or re-link its franchisee).
create or replace function public.guard_user_update() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_role text;
begin
  if auth.uid() is null then return NEW; end if;           -- service role / dashboard
  select role into v_role from public.users where email ilike (auth.jwt() ->> 'email') limit 1;
  if v_role in ('owner','super_admin','admin','manager','staff') then return NEW; end if;
  if OLD.franchisee_id is null and NEW.franchisee_id is not null and NEW.role not in ('owner','super_admin','admin','manager','staff') then
    return NEW;
  end if;
  if NEW.role is distinct from OLD.role or NEW.franchisee_id is distinct from OLD.franchisee_id then
    raise exception 'Permission denied: role and franchisee_id can only be changed by an administrator';
  end if;
  return NEW;
end $$;
