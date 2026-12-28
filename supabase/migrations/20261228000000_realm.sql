-- Jaskier realm: accounts, sync, tavern, ravens, reviews.
-- Every table has row level security. Clients use the publishable key and can only do what is allowed below.

create extension if not exists citext with schema extensions;

/* ================================================================ people */

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username extensions.citext not null unique check (username::text ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  -- Bio, crest, showcases, badges and public statistics, as built by the app.
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 65536),
  xp integer not null default 0,
  week_xp integer not null default 0,
  week_start date not null default date_trunc('week', now())::date,
  visibility text not null default 'public' check (visibility in ('public', 'companions', 'private')),
  ravens text not null default 'everyone' check (ravens in ('everyone', 'companions')),
  -- When the page was last edited, in milliseconds, by the clock of the device used.
  edited_at bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_xp on public.profiles (xp desc) where visibility = 'public';
create index profiles_week on public.profiles (week_start, week_xp desc) where visibility = 'public';

create table public.moderators (
  user_id uuid primary key references public.profiles (id) on delete cascade
);

create table public.companions (
  requester uuid not null references public.profiles (id) on delete cascade,
  addressee uuid not null references public.profiles (id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
create unique index companions_pair on public.companions (least(requester, addressee), greatest(requester, addressee));
create index companions_addressee on public.companions (addressee);

create table public.blocks (
  blocker uuid not null references public.profiles (id) on delete cascade,
  blocked uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index blocks_blocked on public.blocks (blocked);

/* Helper checks run as the owner so policies can consult tables the caller cannot read. */
create schema if not exists private;
grant usage on schema private to anon, authenticated;

create function private.blocked_with(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocks b
    where (b.blocker = (select auth.uid()) and b.blocked = other)
       or (b.blocker = other and b.blocked = (select auth.uid()))
  );
$$;

create function private.companion_of(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.companions c
    where c.accepted_at is not null
      and ((c.requester = (select auth.uid()) and c.addressee = other) or (c.addressee = (select auth.uid()) and c.requester = other))
  );
$$;

create function private.is_moderator() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.moderators m where m.user_id = (select auth.uid()));
$$;

/* ================================================================ tavern */

create table public.boards (
  id text primary key,
  sort integer not null default 0
);
insert into public.boards (id, sort) values
  ('hearth', 1), ('seeking', 2), ('tales', 3), ('theories', 4), ('table', 5), ('makers', 6), ('guildhall', 7);

create table public.threads (
  id uuid primary key default gen_random_uuid(),
  board text not null references public.boards (id),
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 3 and 140),
  body text not null check (char_length(body) between 1 and 8000),
  podcast jsonb check (podcast is null or pg_column_size(podcast) < 4096),
  podcast_id text generated always as (podcast ->> 'id') stored,
  episode jsonb check (episode is null or pg_column_size(episode) < 2048),
  ward boolean not null default false,
  reply_count integer not null default 0,
  cheer_count integer not null default 0,
  removed boolean not null default false,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
create index threads_board on public.threads (board, last_at desc) where not removed;
create index threads_podcast on public.threads (podcast_id, last_at desc) where podcast_id is not null and not removed;
create index threads_author on public.threads (author, created_at desc);

create table public.replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads (id) on delete cascade,
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  cheer_count integer not null default 0,
  removed boolean not null default false,
  created_at timestamptz not null default now()
);
create index replies_thread on public.replies (thread_id, created_at);
create index replies_author on public.replies (author, created_at desc);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  podcast jsonb not null check (pg_column_size(podcast) < 4096),
  podcast_id text not null generated always as (podcast ->> 'id') stored,
  stars smallint not null check (stars between 1 and 5),
  body text not null default '' check (char_length(body) <= 4000),
  cheer_count integer not null default 0,
  removed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (author, podcast_id)
);
create index reviews_podcast on public.reviews (podcast_id, cheer_count desc, created_at desc) where not removed;

create table public.cheers (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('thread', 'reply', 'review')),
  target uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, target)
);
create index cheers_target on public.cheers (kind, target);

create table public.wall_notes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 600),
  created_at timestamptz not null default now()
);
create index wall_profile on public.wall_notes (profile_id, created_at desc);
create index wall_author on public.wall_notes (author, created_at desc);

create table public.rumours (
  id uuid primary key default gen_random_uuid(),
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('show', 'rank', 'badge', 'review', 'accept', 'festival')),
  body text not null check (char_length(body) between 1 and 200),
  podcast jsonb check (podcast is null or pg_column_size(podcast) < 4096),
  created_at timestamptz not null default now()
);
create index rumours_author on public.rumours (author, created_at desc);
create index rumours_recent on public.rumours (created_at desc);

/* ================================================================ ravens */

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  name text check (name is null or char_length(name) between 1 and 60),
  -- Sorted pair of ids for one-to-one talks, so there is only ever one of each.
  pair text unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index members_user on public.conversation_members (user_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index messages_conversation on public.messages (conversation_id, created_at desc);
create index messages_author on public.messages (author, created_at desc);

create function private.member_of(conversation uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members m where m.conversation_id = conversation and m.user_id = (select auth.uid()));
$$;

/* A one-to-one talk falls silent when either side blocks the other. */
create function private.may_speak(conversation uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.member_of(conversation) and not exists (
    select 1 from public.conversations c
    join public.conversation_members m on m.conversation_id = c.id and m.user_id <> (select auth.uid())
    where c.id = conversation and c.pair is not null and private.blocked_with(m.user_id)
  );
$$;

/* Topics look like camp:<conversation id>. CASE keeps the cast away from anything else. */
create function private.may_camp(topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when topic ~ '^camp:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then private.may_speak(substr(topic, 6)::uuid) else false end;
$$;

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('thread', 'reply', 'review', 'wall', 'message', 'profile')),
  target text not null check (char_length(target) <= 64),
  reason text not null check (char_length(reason) between 1 and 500),
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (reporter, kind, target)
);
create index reports_open on public.reports (created_at) where not settled;

/* ================================================================== sync */

create sequence public.sync_seq;
create table public.sync_rows (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  collection text not null check (collection in ('subs', 'states', 'playlists', 'bookmarks', 'queue', 'days', 'ledger', 'badges', 'items', 'profile')),
  id text not null check (char_length(id) <= 160),
  data jsonb not null check (pg_column_size(data) < 262144),
  -- Client clock in milliseconds: the newest edit of a record wins.
  updated_at bigint not null,
  seq bigint not null default nextval('public.sync_seq'),
  primary key (user_id, collection, id)
);
create index sync_cursor on public.sync_rows (user_id, seq);

create function public.push_rows(rows jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  changed integer;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if jsonb_array_length(rows) > 1000 then raise exception 'Too many rows at once'; end if;
  -- One writer per hero at a time keeps seq in commit order, so a reader never skips a row.
  perform pg_advisory_xact_lock(hashtextextended(me::text, 7));
  insert into public.sync_rows as s (user_id, collection, id, data, updated_at, seq)
  select me, r ->> 'collection', r ->> 'id', r -> 'data', least((r ->> 'updatedAt')::bigint, (extract(epoch from now()) * 1000)::bigint + 300000), nextval('public.sync_seq')
  from jsonb_array_elements(rows) r
  on conflict (user_id, collection, id) do update
    set data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq
    where excluded.updated_at > s.updated_at;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

/* XP is counted here from the synced ledger, with a ceiling on what one day of listening could honestly earn. */
create function private.tally(hero uuid, since date default '2000-01-01') returns integer
language sql stable security definer set search_path = '' as $$
  with caps (kind, each_max, day_max) as (
    values ('listen', 26000, 26000), ('episode', 200, 9000), ('show', 6000, 18000), ('bounty', 700, 1300),
           ('badge', 3000, 12000), ('event', 1000, 4000), ('roll', 200, 600), ('social', 120, 900), ('journey', 8000, 16000)
  ),
  entries as (
    select s.data ->> 'kind' as kind, s.data ->> 'day' as day,
           case when jsonb_typeof(s.data -> 'xp') = 'number' then (s.data ->> 'xp')::numeric else 0 end as xp
    from public.sync_rows s
    where s.user_id = hero and s.collection = 'ledger' and s.data -> 'deleted' is distinct from 'true'::jsonb
      and s.data ->> 'day' ~ '^20\d\d-\d\d-\d\d$'
      and s.data ->> 'day' >= since::text and s.data ->> 'day' <= (current_date + 1)::text
  ),
  daily as (
    select least(sum(least(greatest(e.xp, 0), c.each_max)), max(c.day_max)) as xp
    from entries e join caps c using (kind) group by e.kind, e.day
  )
  select least(coalesce(sum(xp), 0), 2000000000)::integer from daily;
$$;

create function public.publish_profile(display_name text, data jsonb, visibility text, ravens text, edited_at bigint) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  edited bigint := least(publish_profile.edited_at, (extract(epoch from now()) * 1000)::bigint + 300000);
  saved public.profiles;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  -- A device that has not heard of the latest edit yet must not bring the old page back.
  update public.profiles p set
    display_name = left(btrim(publish_profile.display_name), 40),
    data = publish_profile.data,
    visibility = publish_profile.visibility,
    ravens = publish_profile.ravens,
    edited_at = edited
  where p.id = me and edited >= p.edited_at;
  update public.profiles p set
    xp = private.tally(me),
    week_start = date_trunc('week', now())::date,
    week_xp = private.tally(me, date_trunc('week', now())::date),
    updated_at = now()
  where p.id = me returning p.* into saved;
  return saved;
end;
$$;

/* ============================================================== accounts */

create function private.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wish text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  chosen text;
begin
  if wish !~ '^[a-z0-9_]{3,20}$' then wish := 'traveller_' || substr(new.id::text, 1, 6); end if;
  chosen := wish;
  while exists (select 1 from public.profiles p where p.username::text = chosen) loop
    chosen := left(wish, 15) || '_' || substr(md5(random()::text), 1, 4);
  end loop;
  insert into public.profiles (id, username, display_name)
  values (new.id, chosen, coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 40), ''), chosen));
  return new;
end;
$$;
create trigger on_signup after insert on auth.users for each row execute function private.on_signup();

create function public.username_free(name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select lower(name) ~ '^[a-z0-9_]{3,20}$' and not exists (select 1 from public.profiles p where p.username::text = lower(name));
$$;

create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  -- Everything else hangs off this row and goes with it. The app removes uploaded pictures first.
  delete from auth.users where id = (select auth.uid());
end;
$$;

/* The name card shown beside anything a hero writes, even when their full profile is hidden. */
create function public.cards(ids uuid[])
returns table (id uuid, username text, display_name text, xp integer, card jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username::text, p.display_name, p.xp,
    jsonb_build_object('avatar', p.data -> 'avatar', 'frame', p.data -> 'frame', 'title', p.data -> 'title', 'heroClass', p.data -> 'heroClass')
  from public.profiles p
  where p.id = any (ids[1:200]) and not private.blocked_with(p.id);
$$;

/* ================================================ befriending and talking */

create function public.befriend(other uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if me = other then raise exception 'You are already your own best companion'; end if;
  if private.blocked_with(other) then raise exception 'That hero cannot be reached'; end if;
  update public.companions set accepted_at = now() where requester = other and addressee = me and accepted_at is null;
  if found then return 'accepted'; end if;
  if (select count(*) from public.companions c where c.requester = me and c.created_at > now() - interval '1 hour') > 30 then
    raise exception 'Too many invitations at once. Try again later';
  end if;
  insert into public.companions (requester, addressee) values (me, other) on conflict do nothing;
  return 'asked';
end;
$$;

create function public.start_conversation(people uuid[], title text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  everyone uuid[];
  key text;
  found_id uuid;
  p record;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select array_agg(distinct x) into everyone from unnest(people || me) x;
  if array_length(everyone, 1) not between 2 and 12 then raise exception 'A party holds two to twelve heroes'; end if;
  for p in select pr.id, pr.ravens from public.profiles pr where pr.id = any (everyone) and pr.id <> me loop
    if private.blocked_with(p.id) then raise exception 'That hero cannot be reached'; end if;
    if p.ravens = 'companions' and not private.companion_of(p.id) then raise exception 'That hero only accepts ravens from companions'; end if;
    if array_length(everyone, 1) > 2 and not private.companion_of(p.id) then raise exception 'Only companions can be added to a party'; end if;
  end loop;
  if array_length(everyone, 1) = 2 then
    key := (select string_agg(x::text, ':' order by x) from unnest(everyone) x);
    select c.id into found_id from public.conversations c where c.pair = key;
    if found_id is not null then return found_id; end if;
  end if;
  insert into public.conversations (name, pair, created_by) values (nullif(btrim(title), ''), key, me) returning id into found_id;
  insert into public.conversation_members (conversation_id, user_id) select found_id, x from unnest(everyone) x;
  return found_id;
end;
$$;

create function public.my_conversations()
returns table (id uuid, name text, last_at timestamptz, members uuid[], last_body text, last_author uuid, unread bigint)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.name, c.last_at,
    (select array_agg(m.user_id) from public.conversation_members m where m.conversation_id = c.id),
    l.body, l.author,
    (select count(*) from public.messages x where x.conversation_id = c.id and x.created_at > me.read_at and x.author <> me.user_id)
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  left join lateral (select x.body, x.author from public.messages x where x.conversation_id = c.id order by x.created_at desc limit 1) l on true
  where me.user_id = (select auth.uid())
  order by c.last_at desc limit 100;
$$;

create function public.leave_conversation(conversation uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.conversation_members m where m.conversation_id = conversation and m.user_id = (select auth.uid());
$$;

create function public.board_counts() returns table (board text, threads bigint, last_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select t.board, count(*), max(t.last_at) from public.threads t where not t.removed group by t.board;
$$;

/* ============================================================== triggers */

create function private.slow_down() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recent integer;
begin
  execute format('select count(*) from public.%I where author = $1 and created_at > now() - $2::interval', tg_table_name)
    into recent using new.author, tg_argv[1];
  if recent >= tg_argv[0]::integer then
    raise exception 'Slow down a little, bard. Try again in a few minutes';
  end if;
  return new;
end;
$$;
create trigger slow_down before insert on public.threads for each row execute function private.slow_down('6', '15 minutes');
create trigger slow_down before insert on public.replies for each row execute function private.slow_down('30', '10 minutes');
create trigger slow_down before insert on public.messages for each row execute function private.slow_down('60', '2 minutes');
create trigger slow_down before insert on public.wall_notes for each row execute function private.slow_down('12', '15 minutes');
create trigger slow_down before insert on public.reviews for each row execute function private.slow_down('20', '1 hour');
create trigger slow_down before insert on public.rumours for each row execute function private.slow_down('60', '1 hour');

/* Authors may revise a review, but only a moderator decides whether it is taken down or restored. */
create function private.guard_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed is distinct from old.removed and not private.is_moderator() then
    raise exception 'Only a moderator can do that' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_removed before update of removed on public.reviews for each row execute function private.guard_removed();

create function private.on_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.threads set reply_count = reply_count + 1, last_at = new.created_at where id = new.thread_id;
    perform realtime.send(jsonb_build_object('thread', new.thread_id), 'reply', 'thread:' || new.thread_id, true);
  elsif tg_op = 'UPDATE' then
    update public.threads set reply_count = greatest(0, reply_count + case when new.removed then -1 else 1 end) where id = new.thread_id;
  elsif not old.removed then
    update public.threads set reply_count = greatest(0, reply_count - 1) where id = old.thread_id;
  end if;
  return null;
end;
$$;
create trigger on_reply after insert or delete on public.replies for each row execute function private.on_reply();
create trigger on_reply_moderated after update of removed on public.replies for each row when (new.removed is distinct from old.removed) execute function private.on_reply();

create function private.on_cheer() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.cheers := coalesce(new, old);
  step integer := case when tg_op = 'INSERT' then 1 else -1 end;
begin
  case c.kind
    when 'thread' then update public.threads set cheer_count = greatest(0, cheer_count + step) where id = c.target;
    when 'reply' then update public.replies set cheer_count = greatest(0, cheer_count + step) where id = c.target;
    else update public.reviews set cheer_count = greatest(0, cheer_count + step) where id = c.target;
  end case;
  return null;
end;
$$;
create trigger on_cheer after insert or delete on public.cheers for each row execute function private.on_cheer();

/* Ring the private bell of everyone in the conversation. The message itself is fetched under RLS. */
create function private.on_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  update public.conversations set last_at = new.created_at where id = new.conversation_id;
  update public.conversation_members set read_at = new.created_at where conversation_id = new.conversation_id and user_id = new.author;
  for m in select user_id from public.conversation_members where conversation_id = new.conversation_id loop
    perform realtime.send(jsonb_build_object('conversation', new.conversation_id), 'raven', 'hero:' || m.user_id, true);
  end loop;
  return null;
end;
$$;
create trigger on_message after insert on public.messages for each row execute function private.on_message();

create function private.on_companion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'companion', 'hero:' || new.addressee, true);
  if new.accepted_at is not null then perform realtime.send('{}'::jsonb, 'companion', 'hero:' || new.requester, true); end if;
  return null;
end;
$$;
create trigger on_companion after insert or update on public.companions for each row execute function private.on_companion();

create function private.on_block() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.companions where (requester = new.blocker and addressee = new.blocked) or (requester = new.blocked and addressee = new.blocker);
  return null;
end;
$$;
create trigger on_block after insert on public.blocks for each row execute function private.on_block();

/* ==================================================== row level security */

alter table public.profiles enable row level security;
alter table public.moderators enable row level security;
alter table public.companions enable row level security;
alter table public.blocks enable row level security;
alter table public.boards enable row level security;
alter table public.threads enable row level security;
alter table public.replies enable row level security;
alter table public.reviews enable row level security;
alter table public.cheers enable row level security;
alter table public.wall_notes enable row level security;
alter table public.rumours enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.reports enable row level security;
alter table public.sync_rows enable row level security;

/* Start from nothing, then grant precisely what each role needs. */
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.blocked_with(uuid), private.companion_of(uuid), private.is_moderator(), private.member_of(uuid), private.may_speak(uuid), private.may_camp(text) to anon, authenticated;

grant select on public.profiles, public.boards, public.threads, public.replies, public.reviews, public.wall_notes to anon, authenticated;
grant execute on function public.username_free(text), public.board_counts(), public.cards(uuid[]) to anon, authenticated;

grant insert (board, title, body, podcast, episode, ward), delete on public.threads to authenticated;
grant update (removed) on public.threads, public.replies, public.reviews to authenticated;
grant insert (thread_id, body), delete on public.replies to authenticated;
grant insert (podcast, stars, body), delete on public.reviews to authenticated;
grant update (podcast, stars, body) on public.reviews to authenticated;
grant select, insert (kind, target), delete on public.cheers to authenticated;
grant insert (profile_id, body), delete on public.wall_notes to authenticated;
grant select, insert (kind, body, podcast) on public.rumours to authenticated;
grant select, delete on public.companions to authenticated;
grant select, insert, delete on public.blocks to authenticated;
grant select on public.moderators, public.conversations, public.conversation_members, public.messages to authenticated;
grant update (read_at) on public.conversation_members to authenticated;
grant insert (conversation_id, body) on public.messages to authenticated;
grant insert (kind, target, reason) on public.reports to authenticated;
grant select, update (settled) on public.reports to authenticated;
grant select, insert, update on public.sync_rows to authenticated;
grant usage on sequence public.sync_seq to authenticated;
grant execute on function public.push_rows(jsonb), public.publish_profile(text, jsonb, text, text, bigint), public.delete_account(), public.befriend(uuid),
  public.start_conversation(uuid[], text), public.my_conversations(), public.leave_conversation(uuid) to authenticated;

create policy "see public heroes" on public.profiles for select to anon, authenticated using (
  id = (select auth.uid())
  or (not private.blocked_with(id) and (visibility = 'public' or (visibility = 'companions' and private.companion_of(id))))
);

create policy "see own office" on public.moderators for select to authenticated using (user_id = (select auth.uid()));

create policy "see own companions" on public.companions for select to authenticated using ((select auth.uid()) in (requester, addressee));
create policy "part ways" on public.companions for delete to authenticated using ((select auth.uid()) in (requester, addressee));

create policy "own blocks" on public.blocks for all to authenticated using (blocker = (select auth.uid())) with check (blocker = (select auth.uid()));

create policy "read boards" on public.boards for select to anon, authenticated using (true);

create policy "read threads" on public.threads for select to anon, authenticated using ((not removed or author = (select auth.uid()) or private.is_moderator()) and not private.blocked_with(author));
create policy "open threads" on public.threads for insert to authenticated with check (author = (select auth.uid()));
create policy "withdraw threads" on public.threads for delete to authenticated using (author = (select auth.uid()));
create policy "moderate threads" on public.threads for update to authenticated using (private.is_moderator()) with check (private.is_moderator());

create policy "read replies" on public.replies for select to anon, authenticated using ((not removed or author = (select auth.uid()) or private.is_moderator()) and not private.blocked_with(author));
create policy "write replies" on public.replies for insert to authenticated with check (
  author = (select auth.uid()) and exists (select 1 from public.threads t where t.id = thread_id and not t.removed)
);
create policy "withdraw replies" on public.replies for delete to authenticated using (author = (select auth.uid()));
create policy "moderate replies" on public.replies for update to authenticated using (private.is_moderator()) with check (private.is_moderator());

create policy "read reviews" on public.reviews for select to anon, authenticated using ((not removed or author = (select auth.uid()) or private.is_moderator()) and not private.blocked_with(author));
create policy "write reviews" on public.reviews for insert to authenticated with check (author = (select auth.uid()));
create policy "revise reviews" on public.reviews for update to authenticated using (author = (select auth.uid()) or private.is_moderator()) with check (author = (select auth.uid()) or private.is_moderator());
create policy "withdraw reviews" on public.reviews for delete to authenticated using (author = (select auth.uid()));

create policy "own cheers" on public.cheers for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "read walls" on public.wall_notes for select to anon, authenticated using (
  not private.blocked_with(author) and exists (select 1 from public.profiles p where p.id = profile_id)
);
create policy "sign walls" on public.wall_notes for insert to authenticated with check (
  author = (select auth.uid()) and not private.blocked_with(profile_id) and exists (select 1 from public.profiles p where p.id = profile_id)
);
create policy "scrub walls" on public.wall_notes for delete to authenticated using ((select auth.uid()) in (author, profile_id) or private.is_moderator());

create policy "hear rumours" on public.rumours for select to authenticated using (author = (select auth.uid()) or private.companion_of(author));
create policy "start rumours" on public.rumours for insert to authenticated with check (author = (select auth.uid()));

create policy "own conversations" on public.conversations for select to authenticated using (private.member_of(id));
create policy "see members" on public.conversation_members for select to authenticated using (private.member_of(conversation_id));
create policy "mark read" on public.conversation_members for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "read ravens" on public.messages for select to authenticated using (private.member_of(conversation_id));
create policy "send ravens" on public.messages for insert to authenticated with check (author = (select auth.uid()) and private.may_speak(conversation_id));

create policy "raise the alarm" on public.reports for insert to authenticated with check (reporter = (select auth.uid()));
create policy "review alarms" on public.reports for select to authenticated using (private.is_moderator());
create policy "settle alarms" on public.reports for update to authenticated using (private.is_moderator()) with check (private.is_moderator());

create policy "own records" on public.sync_rows for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

/* Realtime: a private bell for each hero, reply bells for threads, and campfires for listening together. */
create policy "hear own bells" on realtime.messages for select to authenticated using (
  (select realtime.topic()) = 'hero:' || (select auth.uid())::text
  or (select realtime.topic()) like 'thread:%'
  or private.may_camp((select realtime.topic()))
);
create policy "sit at own campfires" on realtime.messages for insert to authenticated with check (private.may_camp((select realtime.topic())));

/* =============================================================== storage */

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portraits', 'portraits', true, 2097152, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create policy "hang own portraits" on storage.objects for insert to authenticated with check (
  bucket_id = 'portraits' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy "list own portraits" on storage.objects for select to authenticated using (
  bucket_id = 'portraits' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy "take down own portraits" on storage.objects for delete to authenticated using (
  bucket_id = 'portraits' and (storage.foldername(name))[1] = (select auth.uid())::text
);
