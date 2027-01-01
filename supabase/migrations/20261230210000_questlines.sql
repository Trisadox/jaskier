/*
 * Questlines: shows that a hero gathered under one heading, for themselves or for others to see.
 *
 * They are written like every other record that syncs. What may be seen is copied from there by a trigger, so the
 * published list can never differ from the one in its owner's hands, and going private takes it down at once.
 */

alter table public.sync_rows drop constraint sync_rows_collection_check;
alter table public.sync_rows add constraint sync_rows_collection_check
  check (collection in ('subs', 'states', 'playlists', 'bookmarks', 'queue', 'days', 'ledger', 'badges', 'items', 'profile', 'questlines'));

create table public.questlines (
  id uuid primary key,
  author uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  about text not null default '' check (char_length(about) <= 2000),
  icon text not null default '' check (char_length(icon) <= 40),
  -- In order: {"podcast": {"id", "title", "author", "artwork", "feedUrl", "appleId"}, "note"}
  shows jsonb not null default '[]'::jsonb check (jsonb_typeof(shows) = 'array'),
  show_ids text[] not null default '{}',
  show_count integer not null generated always as (cardinality(show_ids)) stored,
  visibility text not null check (visibility in ('public', 'companions')),
  cheer_count integer not null default 0,
  removed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index questlines_author on public.questlines (author, updated_at desc);
create index questlines_loved on public.questlines (cheer_count desc, updated_at desc) where not removed;
create index questlines_shows on public.questlines using gin (show_ids);

create function private.on_questline() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb := new.data;
  title text := left(btrim(coalesce(d ->> 'name', '')), 60);
  listed jsonb;
begin
  if new.id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
  if d -> 'deleted' = 'true'::jsonb or title = '' or coalesce(d ->> 'visibility', '') not in ('public', 'companions') then
    -- One that a moderator took down stays on record, or it could come back by being hidden for a moment.
    delete from public.questlines q where q.id = new.id::uuid and q.author = new.user_id and not q.removed;
    return null;
  end if;
  if (select count(*) from public.questlines q where q.author = new.user_id and q.id <> new.id::uuid) >= 200 then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'podcast', jsonb_build_object(
        'id', left(x.s #>> '{podcast,id}', 60), 'title', left(x.s #>> '{podcast,title}', 200), 'author', left(x.s #>> '{podcast,author}', 200),
        'artwork', left(x.s #>> '{podcast,artwork}', 1000), 'feedUrl', left(x.s #>> '{podcast,feedUrl}', 1000), 'appleId', x.s #> '{podcast,appleId}'),
      'note', left(x.s ->> 'note', 400)) order by x.n), '[]'::jsonb)
    into listed
    from jsonb_array_elements(case when jsonb_typeof(d -> 'shows') = 'array' then d -> 'shows' else '[]'::jsonb end) with ordinality x (s, n)
    where x.n <= 200 and x.s #>> '{podcast,id}' <> '';
  insert into public.questlines as q (id, author, name, about, icon, shows, show_ids, visibility, cheer_count)
  values (new.id::uuid, new.user_id, title, left(coalesce(d ->> 'about', ''), 2000), left(coalesce(d ->> 'icon', ''), 40), listed,
    array(select e #>> '{podcast,id}' from jsonb_array_elements(listed) e), d ->> 'visibility',
    -- It may have been shown before, and cheered at.
    (select count(*) from public.cheers c where c.kind = 'questline' and c.target = new.id::uuid))
  on conflict (id) do update
    set name = excluded.name, about = excluded.about, icon = excluded.icon, shows = excluded.shows, show_ids = excluded.show_ids,
        visibility = excluded.visibility, updated_at = now()
    where q.author = excluded.author;
  return null;
exception when others then
  -- A list that cannot be shown must never keep everything else from syncing.
  return null;
end;
$$;
create trigger on_questline after insert or update of data on public.sync_rows
  for each row when (new.collection = 'questlines') execute function private.on_questline();

create trigger guard_removed before update of removed on public.questlines for each row execute function private.guard_removed();

/* Cheers and reports know questlines as well. */
alter table public.cheers drop constraint cheers_kind_check;
alter table public.cheers add constraint cheers_kind_check check (kind in ('thread', 'reply', 'review', 'questline'));
alter table public.reports drop constraint reports_kind_check;
alter table public.reports add constraint reports_kind_check check (kind in ('thread', 'reply', 'review', 'wall', 'message', 'profile', 'questline'));

create or replace function private.on_cheer() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.cheers := coalesce(new, old);
  step integer := case when tg_op = 'INSERT' then 1 else -1 end;
begin
  case c.kind
    when 'thread' then update public.threads set cheer_count = greatest(0, cheer_count + step) where id = c.target;
    when 'reply' then update public.replies set cheer_count = greatest(0, cheer_count + step) where id = c.target;
    when 'questline' then update public.questlines set cheer_count = greatest(0, cheer_count + step) where id = c.target;
    else update public.reviews set cheer_count = greatest(0, cheer_count + step) where id = c.target;
  end case;
  return null;
end;
$$;

alter table public.questlines enable row level security;
revoke all on public.questlines from anon, authenticated;
revoke execute on function private.on_questline() from public, anon, authenticated;
grant select on public.questlines to anon, authenticated;
grant update (removed) on public.questlines to authenticated;

create policy "read questlines" on public.questlines for select to anon, authenticated using (
  author = (select auth.uid()) or private.is_moderator()
  or (not removed and not private.blocked_with(author) and (visibility = 'public' or private.companion_of(author)))
);
create policy "moderate questlines" on public.questlines for update to authenticated using (private.is_moderator()) with check (private.is_moderator());
