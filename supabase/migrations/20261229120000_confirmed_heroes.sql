-- A hero enters the register once the email address is confirmed. Until then the name stays free: for others, and for the
-- same person trying again after a slip in the address.
--
-- An address that signs up again before that keeps the names typed the first time, perhaps by somebody else. So the app
-- repeats them along with the code, and they count for as long as the page has not been edited.

create or replace function private.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wish text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  chosen text;
begin
  if new.email_confirmed_at is null then return new; end if;
  if wish !~ '^[a-z0-9_]{3,20}$' then wish := 'traveller_' || substr(new.id::text, 1, 6); end if;
  chosen := wish;
  while exists (select 1 from public.profiles p where p.username::text = chosen and p.id <> new.id) loop
    chosen := left(wish, 15) || '_' || substr(md5(random()::text), 1, 4);
  end loop;
  insert into public.profiles as p (id, username, display_name)
  values (new.id, chosen, coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 40), ''), chosen))
  on conflict (id) do update set username = excluded.username, display_name = excluded.display_name where p.edited_at = 0;
  return new;
end;
$$;

create trigger on_confirm after update on auth.users for each row
when (new.email_confirmed_at is not null and (old.email_confirmed_at is null or old.raw_user_meta_data is distinct from new.raw_user_meta_data))
execute function private.on_signup();
