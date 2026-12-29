-- A conversation ends when its last member leaves or deletes their account. Nothing of it may stay behind.

create function private.on_member_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Two people leaving at once wait for each other here, so that the second one sees an empty room.
  perform 1 from public.conversations c where c.id = old.conversation_id for update;
  delete from public.conversations c
  where c.id = old.conversation_id
    and not exists (select 1 from public.conversation_members m where m.conversation_id = c.id);
  return null;
end;
$$;
create trigger on_member_gone after delete on public.conversation_members for each row execute function private.on_member_gone();

delete from public.conversations c
where not exists (select 1 from public.conversation_members m where m.conversation_id = c.id);