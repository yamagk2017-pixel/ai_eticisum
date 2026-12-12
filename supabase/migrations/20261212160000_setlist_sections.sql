-- セットリー: one setlist page can hold several stages of the same group at one event
-- (e.g. a festival where the group plays twice: 1回目のライブ / 2回目のライブ).
-- setlists.sections holds the heading of each stage; setlist_songs.section says which stage a song
-- belongs to (0-based index into sections). positions stay unique across the whole setlist.
-- A setlist without sections (sections is null) works exactly as before.
-- Shows that are separate performances (昼の部・夜の部 with their own tickets) still become separate
-- setlists (part_index); sections are only for several stages inside one event.

alter table imd.setlists add column if not exists sections jsonb;
alter table imd.setlist_songs add column if not exists section int not null default 0;

comment on column imd.setlists.sections is
  'Stages within one event: [{"label":text|null,"start_time":"HH:MM"|null,"venue_name":text|null}]. null = one setlist without sections.';
comment on column imd.setlist_songs.section is
  '0-based index into setlists.sections. Always 0 when the setlist has no sections.';

-- Keeps only the heading fields of each stage (songs are stored in setlist_songs).
create or replace function imd.setlist_section_meta(p_sections jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_sections is null or jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then null
    else (
      select jsonb_agg(jsonb_build_object(
               'label', nullif(btrim(e.value->>'label'), ''),
               'start_time', case when btrim(coalesce(e.value->>'start_time', '')) ~ '^\d{2}:\d{2}$'
                                  then btrim(e.value->>'start_time') end,
               'venue_name', nullif(btrim(e.value->>'venue_name'), ''))
             order by e.ord)
        from jsonb_array_elements(p_sections) with ordinality as e(value, ord)
    )
  end;
$$;

-- Same as before, but a show may carry "sections": [{label, start_time, venue_name, songs: [...]}]
-- in place of "songs". Then all stages go into the one setlist of that show.
create or replace function imd.setlist_publish_pending(
  p_submission_id uuid,
  p_group_id uuid default null,
  p_actor text default 'chat'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub imd.setlist_submissions%rowtype;
  v_ex jsonb;
  v_group uuid;
  v_group_name text;
  v_setlist imd.setlists%rowtype;
  v_setlist_id uuid;
  v_locked text[] := '{}';
  v_sources jsonb := '{}'::jsonb;
  v_field text;
  v_value text;
  v_handle text;
  v_official boolean;
  v_perfs jsonb;
  v_perf jsonb;
  v_part int;
  v_first uuid;
  v_sections jsonb;
begin
  select * into v_sub from imd.setlist_submissions where id = p_submission_id for update;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;
  if v_sub.status = 'discarded' then
    raise exception 'submission % is discarded', p_submission_id;
  end if;

  v_ex := v_sub.extraction;
  v_perfs := case
    when v_ex is not null and jsonb_typeof(v_ex->'performances') = 'array' and jsonb_array_length(v_ex->'performances') > 0
      then v_ex->'performances'
    when v_ex is not null and jsonb_typeof(v_ex->'songs') = 'array' and jsonb_array_length(v_ex->'songs') > 0
      then jsonb_build_array(jsonb_build_object('label', null, 'start_time', v_ex->'start_time', 'songs', v_ex->'songs'))
    else '[]'::jsonb
  end;
  if jsonb_array_length(v_perfs) = 0 then
    raise exception 'submission % has no extracted songs; use setlist_reextract_submission instead', p_submission_id;
  end if;

  v_group := coalesce(p_group_id, v_sub.forced_group_id, v_sub.candidate_group_id);
  if v_group is null then
    raise exception 'group is required for submission %', p_submission_id;
  end if;
  select name_ja into v_group_name from imd.groups where id = v_group;
  if not found then
    raise exception 'group % not found', v_group;
  end if;

  for v_perf, v_part in
    select p.value, (p.ord - 1)::int from jsonb_array_elements(v_perfs) with ordinality as p(value, ord)
  loop
    v_setlist_id := null;
    v_locked := '{}';
    v_sources := '{}'::jsonb;
    select * into v_setlist from imd.setlists where submission_id = v_sub.id and part_index = v_part;
    if not found and v_part = 0 and v_sub.setlist_id is not null then
      select * into v_setlist from imd.setlists where id = v_sub.setlist_id;
    end if;
    if found then
      v_locked := v_setlist.locked_fields;
      v_sources := v_setlist.field_sources;
      v_setlist_id := v_setlist.id;
    end if;

    if v_setlist_id is null then
      insert into imd.setlists (submission_id, part_index, group_id, source_url, source_tweet_id)
      values (v_sub.id, v_part, v_group, v_sub.source_url, v_sub.tweet_id)
      returning id into v_setlist_id;
    elsif not ('group_id' = any(v_locked)) then
      update imd.setlists set group_id = v_group where id = v_setlist_id;
    end if;

    -- Event fields: only those not fixed by hand.
    foreach v_field in array array['event_name', 'event_date', 'start_time', 'venue_name'] loop
      continue when v_field = any(v_locked);
      v_value := nullif(btrim(case when v_field = 'start_time' then v_perf->>'start_time' else v_ex->>v_field end), '');
      if v_field = 'event_name' and nullif(btrim(v_perf->>'label'), '') is not null then
        v_value := coalesce(v_value, '') || case when v_value is null then '' else '（' end
                   || btrim(v_perf->>'label') || case when v_value is null then '' else '）' end;
      end if;
      if v_field = 'start_time' and v_value is not null and v_value !~ '^\d{2}:\d{2}$' then
        v_value := null;
      end if;
      if v_field = 'event_date' and v_value is not null and v_value !~ '^\d{4}-\d{2}-\d{2}$' then
        v_value := null;
      end if;
      execute format('update imd.setlists set %I = $1::%s where id = $2', v_field,
                     case when v_field = 'event_date' then 'date' else 'text' end)
        using v_value, v_setlist_id;
      if v_value is not null and (v_ex->'sources'->>v_field) is not null then
        v_sources := v_sources || jsonb_build_object(v_field, v_ex->'sources'->>v_field);
      else
        v_sources := v_sources - v_field;
      end if;
    end loop;

    -- Songs (and sections) are locked together: a hand-fixed setlist keeps both.
    if not ('songs' = any(v_locked)) then
      v_sections := case
        when jsonb_typeof(v_perf->'sections') = 'array' and jsonb_array_length(v_perf->'sections') > 0
          then v_perf->'sections'
        else null
      end;
      delete from imd.setlist_songs where setlist_id = v_setlist_id;
      insert into imd.setlist_songs (setlist_id, position, title, kind, is_encore, section)
      select v_setlist_id, row_number() over (order by s.sec, s.ord)::int, btrim(s.song->>'title'),
             case when s.song->>'kind' in ('song', 'se', 'mc', 'other') then s.song->>'kind' else 'song' end,
             coalesce((s.song->>'is_encore')::boolean, false),
             s.sec
        from (
          select 0 as sec, x.song, x.ord
            from jsonb_array_elements(case when v_sections is null then coalesce(v_perf->'songs', '[]'::jsonb) else '[]'::jsonb end)
                 with ordinality as x(song, ord)
          union all
          select (sec.ord - 1)::int, x.song, x.ord
            from jsonb_array_elements(coalesce(v_sections, '[]'::jsonb)) with ordinality as sec(value, ord),
                 jsonb_array_elements(coalesce(sec.value->'songs', '[]'::jsonb)) with ordinality as x(song, ord)
        ) s
       where nullif(btrim(s.song->>'title'), '') is not null;
      update imd.setlists set sections = imd.setlist_section_meta(v_sections) where id = v_setlist_id;
      v_sources := v_sources || jsonb_build_object('songs', coalesce(v_ex->'sources'->>'songs', 'text'));
    end if;

    if not ('costars' = any(v_locked)) then
      delete from imd.setlist_costars where setlist_id = v_setlist_id;
      insert into imd.setlist_costars (setlist_id, position, name, group_id)
      select v_setlist_id, row_number() over (order by c.ord)::int, c.name,
             (select g.id from imd.groups g
               where g.deleted_at is null
                 and imd.setlist_normalize_title(g.name_ja) = imd.setlist_normalize_title(c.name)
               limit 1)
        from (
          select btrim(x.name) as name, x.ord
            from jsonb_array_elements_text(coalesce(v_ex->'costars', '[]'::jsonb)) with ordinality as x(name, ord)
        ) c
       where c.name <> ''
         and imd.setlist_normalize_title(c.name) <> imd.setlist_normalize_title(v_group_name);
      if jsonb_array_length(coalesce(v_ex->'costars', '[]'::jsonb)) > 0 then
        v_sources := v_sources || jsonb_build_object('costars', coalesce(v_ex->'sources'->>'costars', 'text'));
      end if;
    end if;

    update imd.setlists
       set part_index = v_part,
           field_sources = v_sources,
           is_published = case when 'is_published' = any(v_locked) then is_published else true end,
           updated_at = now()
     where id = v_setlist_id;
    perform imd.setlist_match_spotify(v_setlist_id);
    v_first := coalesce(v_first, v_setlist_id);
  end loop;

  -- Learn the poster's account when it is not the group's official one.
  v_handle := lower(nullif(btrim(v_sub.author_handle), ''));
  if v_handle is not null then
    select exists (
      select 1 from imd.external_ids e
       where e.group_id = v_group and e.service = 'x'
         and (lower(regexp_replace(coalesce(e.external_id, ''), '^@', '')) = v_handle
              or lower(regexp_replace(coalesce(e.url, ''), '/+$', '')) like '%/' || v_handle)
    ) into v_official;
    if not v_official then
      insert into imd.setlist_member_accounts (handle, group_id, source)
      values (v_handle, v_group, 'learned')
      on conflict (handle) do nothing;
    end if;
  end if;

  update imd.setlist_submissions
     set status = 'published',
         pending_reason = null,
         forced_group_id = v_group,
         setlist_id = v_first,
         updated_at = now()
   where id = v_sub.id;

  insert into imd.setlist_edits (setlist_id, submission_id, action, after, actor)
  values (v_first, v_sub.id, 'publish_pending',
          jsonb_build_object('group_id', v_group, 'setlists', jsonb_array_length(v_perfs)), p_actor);

  return v_first;
end;
$$;

-- Same as before, but each song may carry "section" (0-based). Missing means 0.
-- The stage headings (setlists.sections) are left as they are; use setlist_replace_sections to change them.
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
           'title', title, 'kind', kind, 'is_encore', is_encore, 'section', section,
           'spotify_track_id', spotify_track_id)
           order by position), '[]'::jsonb)
    into v_before
    from imd.setlist_songs where setlist_id = p_setlist_id;

  delete from imd.setlist_songs where setlist_id = p_setlist_id;

  insert into imd.setlist_songs (setlist_id, position, title, kind, is_encore, section, spotify_track_id, spotify_locked)
  select p_setlist_id,
         e.ord,
         e.item ->> 'title',
         coalesce(e.item ->> 'kind', 'song'),
         coalesce((e.item ->> 'is_encore')::boolean, false),
         greatest(coalesce((e.item ->> 'section')::int, 0), 0),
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

-- Replaces the stages and their songs of one setlist by hand:
--   p_sections = [{"label":null,"start_time":"10:00","venue_name":"…","songs":[{"title":…,"kind":…,"is_encore":…}]}, …]
-- null or [] removes the stages (songs stay, as one list). Songs and stages are then locked against
-- automatic updates. Can be undone with setlist_revert_edit.
create or replace function imd.setlist_replace_sections(
  p_setlist_id uuid,
  p_sections jsonb,
  p_actor text default 'chat'
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_count int;
begin
  if p_sections is not null and jsonb_typeof(p_sections) <> 'array' then
    raise exception 'p_sections must be a JSON array or null';
  end if;
  if p_sections is not null and exists (
    select 1 from jsonb_array_elements(p_sections) e where jsonb_typeof(e.value->'songs') <> 'array'
  ) then
    raise exception 'every section needs a "songs" array';
  end if;

  select jsonb_build_object(
           'sections', s.sections,
           'songs', coalesce((
             select jsonb_agg(jsonb_build_object('title', x.title, 'kind', x.kind, 'is_encore', x.is_encore,
                                                 'section', x.section)
                              || case when x.spotify_locked then jsonb_build_object('spotify_track_id', x.spotify_track_id)
                                      else '{}'::jsonb end
                              order by x.position)
               from imd.setlist_songs x where x.setlist_id = s.id), '[]'::jsonb))
    into v_before
    from imd.setlists s where s.id = p_setlist_id;
  if v_before is null then
    raise exception 'setlist % not found', p_setlist_id;
  end if;

  if p_sections is null or jsonb_array_length(p_sections) = 0 then
    update imd.setlist_songs set section = 0 where setlist_id = p_setlist_id;
  else
    delete from imd.setlist_songs where setlist_id = p_setlist_id;
    insert into imd.setlist_songs (setlist_id, position, title, kind, is_encore, section, spotify_track_id, spotify_locked)
    select p_setlist_id,
           row_number() over (order by sec.ord, x.ord)::int,
           btrim(x.song->>'title'),
           case when x.song->>'kind' in ('song', 'se', 'mc', 'other') then x.song->>'kind' else 'song' end,
           coalesce((x.song->>'is_encore')::boolean, false),
           (sec.ord - 1)::int,
           nullif(x.song->>'spotify_track_id', ''),
           (x.song ? 'spotify_track_id')
      from jsonb_array_elements(p_sections) with ordinality as sec(value, ord),
           jsonb_array_elements(sec.value->'songs') with ordinality as x(song, ord)
     where nullif(btrim(x.song->>'title'), '') is not null;
  end if;

  update imd.setlists
     set sections = imd.setlist_section_meta(p_sections),
         updated_at = now(),
         field_sources = field_sources || '{"songs":"manual"}'::jsonb,
         locked_fields = array(select distinct unnest(locked_fields || array['songs']))
   where id = p_setlist_id;

  insert into imd.setlist_edits (setlist_id, action, field, before, after, actor)
  values (p_setlist_id, 'replace_sections', 'songs', v_before, p_sections, p_actor);

  perform imd.setlist_match_spotify(p_setlist_id);
  select count(*) into v_count from imd.setlist_songs where setlist_id = p_setlist_id;
  return v_count;
end;
$$;

-- Adds one stage to an existing setlist, e.g. when the group's 2nd stage of the same event came in
-- a separate post. p_section = {"label":…,"start_time":…,"venue_name":…,"songs":[…]}.
-- A setlist without stages first becomes stage 1 (its start time and venue move into that stage).
-- When p_submission_id is given, that post is marked published on this setlist (its extraction kept).
create or replace function imd.setlist_add_section(
  p_setlist_id uuid,
  p_section jsonb,
  p_submission_id uuid default null,
  p_extraction jsonb default null,
  p_actor text default 'claude'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_setlist imd.setlists%rowtype;
  v_current jsonb;
  v_new_venue text;
begin
  if p_section is null or jsonb_typeof(p_section->'songs') <> 'array' or jsonb_array_length(p_section->'songs') = 0 then
    raise exception 'p_section needs a non-empty "songs" array';
  end if;
  select * into v_setlist from imd.setlists where id = p_setlist_id for update;
  if not found then
    raise exception 'setlist % not found', p_setlist_id;
  end if;

  -- Current stages with their songs, in the shape setlist_replace_sections takes.
  select coalesce(jsonb_agg(m.meta || jsonb_build_object('songs', coalesce((
           select jsonb_agg(jsonb_build_object('title', x.title, 'kind', x.kind, 'is_encore', x.is_encore)
                            || case when x.spotify_locked then jsonb_build_object('spotify_track_id', x.spotify_track_id)
                                    else '{}'::jsonb end
                            order by x.position)
             from imd.setlist_songs x where x.setlist_id = p_setlist_id and x.section = m.idx), '[]'::jsonb))
           order by m.idx), '[]'::jsonb)
    into v_current
    from (
      select (e.ord - 1)::int as idx, e.value as meta
        from jsonb_array_elements(coalesce(v_setlist.sections,
               jsonb_build_array(jsonb_build_object('label', null, 'start_time', v_setlist.start_time,
                                                    'venue_name', v_setlist.venue_name)))) with ordinality as e(value, ord)
    ) m;

  perform imd.setlist_replace_sections(p_setlist_id, v_current || jsonb_build_array(p_section), p_actor);

  -- The page header shows one start time and venue; with several stages they live in each stage.
  if v_setlist.start_time is not null then
    perform imd.setlist_update_field(p_setlist_id, 'start_time', '', p_actor);
  end if;
  v_new_venue := nullif(btrim(p_section->>'venue_name'), '');
  if v_setlist.venue_name is not null and v_new_venue is not null and v_new_venue <> v_setlist.venue_name then
    perform imd.setlist_update_field(p_setlist_id, 'venue_name', '', p_actor);
  end if;

  if p_submission_id is not null then
    update imd.setlist_submissions
       set status = 'published',
           pending_reason = null,
           error = null,
           extraction = coalesce(p_extraction || jsonb_build_object('reader', p_actor), extraction),
           forced_group_id = v_setlist.group_id,
           setlist_id = p_setlist_id,
           updated_at = now()
     where id = p_submission_id;
    if not found then
      raise exception 'submission % not found', p_submission_id;
    end if;
    insert into imd.setlist_edits (setlist_id, submission_id, action, after, actor)
    values (p_setlist_id, p_submission_id, 'add_section', p_section, p_actor);
  end if;

  return p_setlist_id;
end;
$$;

-- Same as before, plus undoing setlist_replace_sections (and setlist_add_section, which goes through it).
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
  elsif v_edit.action = 'replace_sections' then
    perform imd.setlist_replace_songs(v_edit.setlist_id, v_edit.before->'songs', p_actor);
    update imd.setlists
       set sections = nullif(v_edit.before->'sections', 'null'::jsonb), updated_at = now()
     where id = v_edit.setlist_id;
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

revoke all on function
  imd.setlist_section_meta(jsonb),
  imd.setlist_replace_sections(uuid, jsonb, text),
  imd.setlist_add_section(uuid, jsonb, uuid, jsonb, text)
from public, anon, authenticated;
grant execute on function
  imd.setlist_section_meta(jsonb),
  imd.setlist_replace_sections(uuid, jsonb, text),
  imd.setlist_add_section(uuid, jsonb, uuid, jsonb, text)
to service_role;
