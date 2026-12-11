-- セットリー: when the same (normalized) title appears on several Spotify releases of the group
-- (e.g. a single and the album that later included it), link the newest release instead of
-- leaving the song unlinked. Titles must still match exactly after normalization, so
-- "- Live at ..." / "- Instrumental" versions are never picked for the plain title.
create or replace function imd.setlist_match_spotify(p_setlist_id uuid)
returns integer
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
    select distinct on (s.id) s.id as song_id, t.track_id
    from imd.setlist_songs s
    join imd.setlist_spotify_tracks t
      on t.group_id = v_group
     and t.normalized_name = imd.setlist_normalize_title(s.title)
    where s.setlist_id = p_setlist_id
      and s.kind = 'song'
      and not s.spotify_locked
    order by s.id, t.album_release_date desc nulls last, t.track_id
  )
  update imd.setlist_songs s
     set spotify_track_id = c.track_id
    from candidates c
   where s.id = c.song_id;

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

revoke all on function imd.setlist_match_spotify(uuid) from public, anon, authenticated;
grant execute on function imd.setlist_match_spotify(uuid) to service_role;
