-- セットリー: one post can hold several shows (昼の部・夜の部 ...). Each show becomes its own setlist,
-- numbered by part_index within the submission. The show label is appended to the event name.
alter table imd.setlists add column if not exists part_index int not null default 0;
create unique index if not exists setlists_submission_part_idx
  on imd.setlists(submission_id, part_index) where submission_id is not null;

-- Same as before, but publishes every show in the stored extraction.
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

    if not ('songs' = any(v_locked)) then
      delete from imd.setlist_songs where setlist_id = v_setlist_id;
      insert into imd.setlist_songs (setlist_id, position, title, kind, is_encore)
      select v_setlist_id, s.ord::int, btrim(s.song->>'title'),
             case when s.song->>'kind' in ('song', 'se', 'mc', 'other') then s.song->>'kind' else 'song' end,
             coalesce((s.song->>'is_encore')::boolean, false)
        from jsonb_array_elements(v_perf->'songs') with ordinality as s(song, ord)
       where nullif(btrim(s.song->>'title'), '') is not null;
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

revoke all on function imd.setlist_publish_pending(uuid, uuid, text) from public, anon, authenticated;
grant execute on function imd.setlist_publish_pending(uuid, uuid, text) to service_role;

-- Clears the stored AI extraction and queues the submission, so the next run reads the post again
-- (e.g. after the extraction rules change). Hand-fixed fields stay as they are.
create or replace function imd.setlist_reextract_submission(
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
         extraction = null,
         forced_group_id = coalesce(p_group_id, forced_group_id),
         updated_at = now()
   where id = p_submission_id;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;

  insert into imd.setlist_edits (submission_id, action, after, actor)
  values (p_submission_id, 'reextract', jsonb_build_object('group_id', p_group_id), p_actor);
end;
$$;

revoke all on function imd.setlist_reextract_submission(uuid, uuid, text) from public, anon, authenticated;
grant execute on function imd.setlist_reextract_submission(uuid, uuid, text) to service_role;
