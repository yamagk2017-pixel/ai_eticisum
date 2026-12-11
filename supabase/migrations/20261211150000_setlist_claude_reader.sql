-- セットリー: Claude Code on the operator's Mac reads queued posts instead of the OpenAI API
-- (.claude/skills/setlist-process). These two functions are how it writes the result.

-- Saves what Claude read from the post (same JSON shape as the OpenAI extraction, with
-- "performances") and publishes it for the given group: one setlist per show, hand-fixed
-- fields kept, Spotify matched against the cached catalog, member account learned.
create or replace function imd.setlist_save_extraction(
  p_submission_id uuid,
  p_extraction jsonb,
  p_group_id uuid,
  p_actor text default 'claude'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_extraction is null
     or coalesce(jsonb_typeof(p_extraction->'performances'), '') <> 'array'
     or jsonb_array_length(p_extraction->'performances') = 0 then
    raise exception 'extraction needs a non-empty "performances" array';
  end if;
  if p_group_id is null then
    raise exception 'group is required; use setlist_hold_submission when the group is unknown';
  end if;

  update imd.setlist_submissions
     set extraction = p_extraction || jsonb_build_object('reader', p_actor),
         forced_group_id = p_group_id,
         error = null,
         updated_at = now()
   where id = p_submission_id;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;

  return imd.setlist_publish_pending(p_submission_id, p_group_id, p_actor);
end;
$$;

-- Puts a post on hold with a reason (and an optional note for the operator), e.g. when it has no
-- setlist or the group is not in IMDB. What was read can be kept so a later publish needs no re-read.
create or replace function imd.setlist_hold_submission(
  p_submission_id uuid,
  p_reason text,
  p_note text default null,
  p_extraction jsonb default null,
  p_candidate_group_id uuid default null,
  p_actor text default 'claude'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_reason not in ('unofficial_account', 'group_unresolved', 'no_setlist', 'extraction_failed', 'fetch_failed') then
    raise exception 'unknown reason %', p_reason;
  end if;

  update imd.setlist_submissions
     set status = 'pending',
         pending_reason = p_reason,
         error = p_note,
         extraction = coalesce(p_extraction || jsonb_build_object('reader', p_actor), extraction),
         candidate_group_id = coalesce(p_candidate_group_id, candidate_group_id),
         updated_at = now()
   where id = p_submission_id;
  if not found then
    raise exception 'submission % not found', p_submission_id;
  end if;

  insert into imd.setlist_edits (submission_id, action, after, actor)
  values (p_submission_id, 'hold', jsonb_build_object('reason', p_reason, 'note', p_note), p_actor);
end;
$$;

revoke all on function imd.setlist_save_extraction(uuid, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function imd.setlist_hold_submission(uuid, text, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function imd.setlist_save_extraction(uuid, jsonb, uuid, text) to service_role;
grant execute on function imd.setlist_hold_submission(uuid, text, text, jsonb, uuid, text) to service_role;
