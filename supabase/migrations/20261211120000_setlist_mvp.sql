-- セットリー (/setlist) MVP.
-- X post URL -> fetch -> AI extraction -> Spotify match -> publish or hold.
-- No Sanity. Every manual fix goes through the imd.setlist_* functions below
-- (see docs/SETLIST_OPERATIONS.md), never through direct table writes.

-- 1. Every received URL / text, kept whatever the outcome.
create table imd.setlist_submissions (
  id uuid primary key default gen_random_uuid(),
  tweet_id text unique,
  source_url text,
  source_kind text not null default 'x' check (source_kind in ('x', 'text')),
  author_handle text,
  posted_at timestamptz,
  raw_text text,
  image_urls text[] not null default '{}',
  extraction jsonb,
  status text not null default 'processing'
    check (status in ('processing', 'queued', 'published', 'pending', 'discarded')),
  pending_reason text
    check (pending_reason is null or pending_reason in (
      'unofficial_account',   -- group is in IMDB but the poster is not its registered X account
      'group_unresolved',     -- IMDB未登録 or could not tell which group
      'no_setlist',           -- AI found no setlist in the post
      'extraction_failed',    -- AI call failed
      'fetch_failed'          -- could not read the post
    )),
  candidate_group_id uuid references imd.groups(id) on delete set null,
  forced_group_id uuid references imd.groups(id) on delete set null,
  error text,
  submitted_by text,
  setlist_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index setlist_submissions_status_idx on imd.setlist_submissions(status, created_at desc);

-- 2. One published setlist.
create table imd.setlists (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid references imd.setlist_submissions(id) on delete set null,
  group_id uuid not null references imd.groups(id) on delete cascade,
  event_name text,
  event_date date,
  start_time text check (start_time is null or start_time ~ '^\d{2}:\d{2}$'),
  venue_name text,
  source_url text,
  source_tweet_id text,
  ticketdive_event_url text,
  is_published boolean not null default true,
  -- field -> 'text' | 'image' | 'ticketdive' | 'manual'
  field_sources jsonb not null default '{}'::jsonb,
  -- fields fixed by hand; automatic processing never overwrites them
  locked_fields text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index setlists_group_date_idx on imd.setlists(group_id, event_date desc);
create index setlists_created_idx on imd.setlists(created_at desc);

alter table imd.setlist_submissions
  add constraint setlist_submissions_setlist_fk
  foreign key (setlist_id) references imd.setlists(id) on delete set null;

create table imd.setlist_songs (
  id uuid primary key default gen_random_uuid(),
  setlist_id uuid not null references imd.setlists(id) on delete cascade,
  position int not null,
  title text not null,
  kind text not null default 'song' check (kind in ('song', 'se', 'mc', 'other')),
  is_encore boolean not null default false,
  spotify_track_id text,
  spotify_locked boolean not null default false,
  unique (setlist_id, position)
);

create table imd.setlist_costars (
  id uuid primary key default gen_random_uuid(),
  setlist_id uuid not null references imd.setlists(id) on delete cascade,
  position int not null,
  name text not null,
  group_id uuid references imd.groups(id) on delete set null,
  unique (setlist_id, position)
);

create table imd.setlist_edits (
  id bigint generated always as identity primary key,
  setlist_id uuid references imd.setlists(id) on delete set null,
  submission_id uuid references imd.setlist_submissions(id) on delete set null,
  action text not null,
  field text,
  before jsonb,
  after jsonb,
  actor text not null default 'chat',
  created_at timestamptz not null default now()
);
create index setlist_edits_setlist_idx on imd.setlist_edits(setlist_id, created_at desc);

-- Access: the public reads published setlists only; everything else is server-only.
alter table imd.setlist_submissions enable row level security;
alter table imd.setlists enable row level security;
alter table imd.setlist_songs enable row level security;
alter table imd.setlist_costars enable row level security;
alter table imd.setlist_edits enable row level security;

revoke all on imd.setlist_submissions, imd.setlists, imd.setlist_songs, imd.setlist_costars,
  imd.setlist_edits from public, anon, authenticated;
grant select on imd.setlists, imd.setlist_songs, imd.setlist_costars to anon, authenticated;
grant select, insert, update, delete on imd.setlist_submissions, imd.setlists, imd.setlist_songs,
  imd.setlist_costars, imd.setlist_edits to service_role;

create policy setlists_public_read on imd.setlists
  for select to anon, authenticated using (is_published);
create policy setlist_songs_public_read on imd.setlist_songs
  for select to anon, authenticated
  using (exists (select 1 from imd.setlists s where s.id = setlist_id and s.is_published));
create policy setlist_costars_public_read on imd.setlist_costars
  for select to anon, authenticated
  using (exists (select 1 from imd.setlists s where s.id = setlist_id and s.is_published));

-- ---------------------------------------------------------------------------
-- Title normalisation, shared by the app (via RPC) and the SQL matcher.
-- NFKC, lower case, and drop spaces and punctuation. 「ー」 is kept.
create or replace function imd.setlist_normalize_title(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    regexp_replace(
      lower(normalize(coalesce(p, ''), NFKC)),
      '[[:space:][:punct:]、。・「」『』（）【】〔〕［］｛｝〈〉《》！？：；…‥〜～♪☆★♡♥※→←↑↓゛゜　]',
      '',
      'g'
    ),
    ''
  );
$$;

-- Spotify catalogue cache per group; matching runs in SQL against it.
create table imd.setlist_spotify_tracks (
  group_id uuid not null references imd.groups(id) on delete cascade,
  track_id text not null,
  name text not null,
  normalized_name text generated always as (imd.setlist_normalize_title(name)) stored,
  album_release_date text,
  fetched_at timestamptz not null default now(),
  primary key (group_id, track_id)
);
create index setlist_spotify_tracks_norm_idx on imd.setlist_spotify_tracks(group_id, normalized_name);
alter table imd.setlist_spotify_tracks enable row level security;
revoke all on imd.setlist_spotify_tracks from public, anon, authenticated;
grant select, insert, update, delete on imd.setlist_spotify_tracks to service_role;

-- Links songs to Spotify tracks only on an exact normalised match that is unique
-- in the group's catalogue. Hand-set links (spotify_locked) are left alone.
create or replace function imd.setlist_match_spotify(p_setlist_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group uuid;
  v_count int;
begin
  select group_id into v_group from imd.setlists where id = p_setlist_id;
  if v_group is null then
    raise exception 'setlist % not found', p_setlist_id;
  end if;

  with candidates as (
    select s.id as song_id, min(t.track_id) as track_id, count(distinct t.track_id) as n
    from imd.setlist_songs s
    join imd.setlist_spotify_tracks t
      on t.group_id = v_group
     and t.normalized_name = imd.setlist_normalize_title(s.title)
    where s.setlist_id = p_setlist_id
      and s.kind = 'song'
      and not s.spotify_locked
    group by s.id
  )
  update imd.setlist_songs s
     set spotify_track_id = case when c.n = 1 then c.track_id else null end
    from candidates c
   where s.id = c.song_id;

  -- songs with no candidate at all lose any stale automatic link
  update imd.setlist_songs s
     set spotify_track_id = null
   where s.setlist_id = p_setlist_id
     and not s.spotify_locked
     and s.spotify_track_id is not null
     and not exists (
       select 1 from imd.setlist_spotify_tracks t
        where t.group_id = v_group
          and t.track_id = s.spotify_track_id
          and t.normalized_name = imd.setlist_normalize_title(s.title)
     );

  select count(*) into v_count
    from imd.setlist_songs
   where setlist_id = p_setlist_id and spotify_track_id is not null;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Chat-driven editing API. Each call records history and locks the field.

create or replace function imd.setlist_update_field(
  p_setlist_id uuid,
  p_field text,
  p_value text,
  p_actor text default 'chat'
)
returns imd.setlists
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_row imd.setlists;
begin
  if p_field not in ('event_name', 'event_date', 'start_time', 'venue_name', 'group_id', 'is_published') then
    raise exception 'field % cannot be edited', p_field;
  end if;

  select to_jsonb(s) -> p_field into v_before from imd.setlists s where s.id = p_setlist_id;
  if not found then
    raise exception 'setlist % not found', p_setlist_id;
  end if;

  execute format(
    'update imd.setlists set %I = $1::%s, updated_at = now(),
       field_sources = field_sources || jsonb_build_object(%L, ''manual''),
       locked_fields = array(select distinct unnest(locked_fields || array[%L]))
     where id = $2',
    p_field,
    case p_field
      when 'event_date' then 'date'
      when 'group_id' then 'uuid'
      when 'is_published' then 'boolean'
      else 'text'
    end,
    p_field,
    p_field
  ) using nullif(p_value, ''), p_setlist_id;

  insert into imd.setlist_edits (setlist_id, action, field, before, after, actor)
  values (p_setlist_id, 'update_field', p_field, v_before, to_jsonb(nullif(p_value, '')), p_actor);

  if p_field = 'group_id' then
    perform imd.setlist_match_spotify(p_setlist_id);
  end if;

  select * into v_row from imd.setlists where id = p_setlist_id;
  return v_row;
end;
$$;

-- p_songs: [{"title": "...", "kind": "song|se|mc|other", "is_encore": false,
--            "spotify_track_id": "optional; null keeps automatic matching"}]
create or replace function imd.setlist_replace_songs(
  p_setlist_id uuid,
  p_songs jsonb,
  p_actor text default 'chat'
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  if jsonb_typeof(p_songs) <> 'array' then
    raise exception 'p_songs must be a JSON array';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'title', title, 'kind', kind, 'is_encore', is_encore, 'spotify_track_id', spotify_track_id)
           order by position), '[]'::jsonb)
    into v_before
    from imd.setlist_songs where setlist_id = p_setlist_id;

  delete from imd.setlist_songs where setlist_id = p_setlist_id;

  insert into imd.setlist_songs (setlist_id, position, title, kind, is_encore, spotify_track_id, spotify_locked)
  select p_setlist_id,
         e.ord,
         e.item ->> 'title',
         coalesce(e.item ->> 'kind', 'song'),
         coalesce((e.item ->> 'is_encore')::boolean, false),
         nullif(e.item ->> 'spotify_track_id', ''),
         (e.item ? 'spotify_track_id')
    from jsonb_array_elements(p_songs) with ordinality as e(item, ord);

  update imd.setlists
     set updated_at = now(),
         field_sources = field_sources || '{"songs":"manual"}'::jsonb,
         locked_fields = array(select distinct unnest(locked_fields || array['songs']))
   where id = p_setlist_id;

  insert into imd.setlist_edits (setlist_id, action, field, before, after, actor)
  values (p_setlist_id, 'replace_songs', 'songs', v_before, p_songs, p_actor);

  perform imd.setlist_match_spotify(p_setlist_id);
  return jsonb_array_length(p_songs);
end;
$$;

-- Set (track id) or remove (null) one song's Spotify link by hand.
create or replace function imd.setlist_set_song_spotify(
  p_setlist_id uuid,
  p_position int,
  p_spotify_track_id text,
  p_actor text default 'chat'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before text;
begin
  select spotify_track_id into v_before
    from imd.setlist_songs where setlist_id = p_setlist_id and position = p_position;
  if not found then
    raise exception 'song % of setlist % not found', p_position, p_setlist_id;
  end if;

  update imd.setlist_songs
     set spotify_track_id = nullif(p_spotify_track_id, ''), spotify_locked = true
   where setlist_id = p_setlist_id and position = p_position;

  insert into imd.setlist_edits (setlist_id, action, field, before, after, actor)
  values (p_setlist_id, 'set_song_spotify', 'song_' || p_position,
          to_jsonb(v_before), to_jsonb(nullif(p_spotify_track_id, '')), p_actor);
end;
$$;

-- p_costars: [{"name": "...", "group_id": "optional uuid"}]
create or replace function imd.setlist_replace_costars(
  p_setlist_id uuid,
  p_costars jsonb,
  p_actor text default 'chat'
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'group_id', group_id) order by position), '[]'::jsonb)
    into v_before from imd.setlist_costars where setlist_id = p_setlist_id;

  delete from imd.setlist_costars where setlist_id = p_setlist_id;
  insert into imd.setlist_costars (setlist_id, position, name, group_id)
  select p_setlist_id, e.ord, e.item ->> 'name', nullif(e.item ->> 'group_id', '')::uuid
    from jsonb_array_elements(p_costars) with ordinality as e(item, ord);

  update imd.setlists
     set updated_at = now(),
         field_sources = field_sources || '{"costars":"manual"}'::jsonb,
         locked_fields = array(select distinct unnest(locked_fields || array['costars']))
   where id = p_setlist_id;

  insert into imd.setlist_edits (setlist_id, action, field, before, after, actor)
  values (p_setlist_id, 'replace_costars', 'costars', v_before, p_costars, p_actor);
  return jsonb_array_length(p_costars);
end;
$$;

-- Pending item -> process again. With a group, that group is used whoever posted.
-- The app picks queued items up on the next cron run or via /api/setlist/process.
create or replace function imd.setlist_requeue_submission(
  p_submission_id uuid,
  p_group_id uuid default null,
  p_actor text default 'chat'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update imd.setlist_submissions
     set status = 'queued',
         pending_reason = null,
         forced_group_id = coalesce(p_group_id, forced_group_id),
         updated_at = now()
   where id = p_submission_id;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;

  insert into imd.setlist_edits (submission_id, action, after, actor)
  values (p_submission_id, 'requeue', jsonb_build_object('group_id', p_group_id), p_actor);
end;
$$;

create or replace function imd.setlist_discard_submission(
  p_submission_id uuid,
  p_actor text default 'chat'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update imd.setlist_submissions
     set status = 'discarded', updated_at = now()
   where id = p_submission_id;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;

  insert into imd.setlist_edits (submission_id, action, actor)
  values (p_submission_id, 'discard', p_actor);
end;
$$;

-- Restore one field (or songs / costars) to the value before a given edit.
create or replace function imd.setlist_revert_edit(p_edit_id bigint, p_actor text default 'chat')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_edit imd.setlist_edits;
begin
  select * into v_edit from imd.setlist_edits where id = p_edit_id;
  if not found then
    raise exception 'edit % not found', p_edit_id;
  end if;

  if v_edit.action = 'update_field' then
    perform imd.setlist_update_field(v_edit.setlist_id, v_edit.field, v_edit.before #>> '{}', p_actor);
  elsif v_edit.action = 'replace_songs' then
    perform imd.setlist_replace_songs(v_edit.setlist_id, v_edit.before, p_actor);
  elsif v_edit.action = 'replace_costars' then
    perform imd.setlist_replace_costars(v_edit.setlist_id, v_edit.before, p_actor);
  elsif v_edit.action = 'set_song_spotify' then
    perform imd.setlist_set_song_spotify(
      v_edit.setlist_id, substring(v_edit.field from 6)::int, v_edit.before #>> '{}', p_actor);
  else
    raise exception 'edit action % cannot be reverted', v_edit.action;
  end if;
end;
$$;

-- Server-only.
revoke all on function
  imd.setlist_match_spotify(uuid),
  imd.setlist_update_field(uuid, text, text, text),
  imd.setlist_replace_songs(uuid, jsonb, text),
  imd.setlist_set_song_spotify(uuid, int, text, text),
  imd.setlist_replace_costars(uuid, jsonb, text),
  imd.setlist_requeue_submission(uuid, uuid, text),
  imd.setlist_discard_submission(uuid, text),
  imd.setlist_revert_edit(bigint, text)
from public, anon, authenticated;
grant execute on function
  imd.setlist_match_spotify(uuid),
  imd.setlist_update_field(uuid, text, text, text),
  imd.setlist_replace_songs(uuid, jsonb, text),
  imd.setlist_set_song_spotify(uuid, int, text, text),
  imd.setlist_replace_costars(uuid, jsonb, text),
  imd.setlist_requeue_submission(uuid, uuid, text),
  imd.setlist_discard_submission(uuid, text),
  imd.setlist_revert_edit(bigint, text)
to service_role;
grant execute on function imd.setlist_normalize_title(text) to anon, authenticated, service_role;
