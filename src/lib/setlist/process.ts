import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@/lib/supabase/server";
import { extractSetlist, performancesOf, type SetlistExtraction } from "./extract";
import { ensureSpotifyCatalog } from "./spotify-catalog";
import { findTicketDiveEvent } from "./ticketdive";
import { fetchXPost, parseXPostUrl } from "./x-post";

type PendingReason =
  | "unofficial_account"
  | "group_unresolved"
  | "no_setlist"
  | "extraction_failed"
  | "fetch_failed";

type SubmissionRow = {
  id: string;
  tweet_id: string | null;
  source_url: string | null;
  source_kind: "x" | "text";
  author_handle: string | null;
  author_name: string | null;
  submitted_by: string | null;
  posted_at: string | null;
  raw_text: string | null;
  image_urls: string[];
  extraction: SetlistExtraction | null;
  status: string;
  forced_group_id: string | null;
  setlist_id: string | null;
};

type SetlistRow = {
  id: string;
  group_id: string;
  event_name: string | null;
  event_date: string | null;
  start_time: string | null;
  venue_name: string | null;
  field_sources: Record<string, string>;
  locked_fields: string[];
};

type GroupRow = { id: string; name_ja: string | null; slug: string | null };

export type ProcessResult = {
  submissionId: string;
  /** queued: saved and waiting for Claude Code to read it (AI extraction off) */
  status: "published" | "pending" | "discarded" | "queued";
  pendingReason?: PendingReason;
  setlistId?: string;
  /** more than 1 when the post had several shows (昼の部・夜の部 ...) */
  setlistCount?: number;
  groupName?: string | null;
  songs?: number;
  spotifyLinked?: number;
  error?: string;
};

/**
 * OpenAI extraction runs only when SETLIST_AI_EXTRACTION=openai.
 * Otherwise posts wait as "queued" until Claude Code reads them on the operator's Mac
 * (.claude/skills/setlist-process), so no API cost is incurred.
 */
export function isOpenAiExtractionEnabled() {
  return process.env.SETLIST_AI_EXTRACTION === "openai";
}

export function normalizeName(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

function db(): SupabaseClient {
  return createServerClient({ requireServiceRole: true, noStore: true });
}

async function loadGroups(supabase: SupabaseClient) {
  const res = await supabase.schema("imd").from("groups").select("id,name_ja,slug").is("deleted_at", null).limit(5000);
  if (res.error) throw new Error(`groups: ${res.error.message}`);
  return (res.data ?? []) as GroupRow[];
}

async function findGroupByHandle(supabase: SupabaseClient, handle: string | null) {
  if (!handle) return null;
  const lower = handle.toLowerCase();
  const res = await supabase
    .schema("imd")
    .from("external_ids")
    .select("group_id,external_id,url")
    .eq("service", "x")
    .or(`external_id.ilike.${lower},url.ilike.%/${lower}`);
  if (res.error) throw new Error(`external_ids: ${res.error.message}`);
  const rows = (res.data ?? []) as Array<{ group_id: string; external_id: string | null; url: string | null }>;
  const hit = rows.find(
    (r) =>
      r.external_id?.replace(/^@/, "").toLowerCase() === lower ||
      r.url?.replace(/\/+$/, "").toLowerCase().endsWith(`/${lower}`),
  );
  return hit?.group_id ?? null;
}

async function findGroupByMemberAccount(supabase: SupabaseClient, handle: string | null) {
  if (!handle) return null;
  const res = await supabase
    .schema("imd")
    .from("setlist_member_accounts")
    .select("group_id")
    .eq("handle", handle.toLowerCase())
    .maybeSingle();
  return (res.data?.group_id as string | undefined) ?? null;
}

/** Remembers a non-official account so its next post is matched at once. Manual entries win. */
async function rememberMemberAccount(supabase: SupabaseClient, handle: string | null, groupId: string) {
  if (!handle) return;
  await supabase
    .schema("imd")
    .from("setlist_member_accounts")
    .upsert({ handle: handle.toLowerCase(), group_id: groupId, source: "learned" }, { onConflict: "handle", ignoreDuplicates: true });
}

async function setPending(supabase: SupabaseClient, id: string, reason: PendingReason, extra: Record<string, unknown> = {}) {
  await supabase
    .schema("imd")
    .from("setlist_submissions")
    .update({ status: "pending", pending_reason: reason, updated_at: new Date().toISOString(), ...extra })
    .eq("id", id);
}

/** Saves a new URL / text. Re-sending a published post returns it as is; a pending one is retried. */
export async function createSubmission(input: { url?: string | null; text?: string | null; submittedBy?: string | null }) {
  const supabase = db();
  const parsed = parseXPostUrl(`${input.url ?? ""} ${input.text ?? ""}`);
  const text = input.text?.trim() || null;
  if (!parsed && !text) throw new Error("X の投稿URLか本文が必要です");

  if (parsed) {
    const existing = await supabase
      .schema("imd")
      .from("setlist_submissions")
      .select("id,status")
      .eq("tweet_id", parsed.tweetId)
      .maybeSingle();
    if (existing.data) {
      if (existing.data.status === "published" || existing.data.status === "discarded") {
        return { id: existing.data.id as string, duplicate: true, status: existing.data.status as string };
      }
      // a pending/failed post sent again: retry with any newly pasted text
      await supabase
        .schema("imd")
        .from("setlist_submissions")
        .update({
          status: "queued",
          pending_reason: null,
          ...(text ? { raw_text: text, extraction: null } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.data.id);
      return { id: existing.data.id as string, duplicate: false, status: "queued" };
    }
  }

  const handleFromUrl = parsed?.url.match(/x\.com\/([^/]+)\//)?.[1] ?? null;
  const ins = await supabase
    .schema("imd")
    .from("setlist_submissions")
    .insert({
      tweet_id: parsed?.tweetId ?? null,
      source_url: parsed?.url ?? null,
      source_kind: parsed ? "x" : "text",
      author_handle: handleFromUrl,
      raw_text: text,
      status: "processing",
      submitted_by: input.submittedBy ?? null,
    })
    .select("id")
    .single();
  if (ins.error) throw new Error(`submission insert: ${ins.error.message}`);
  return { id: ins.data.id as string, duplicate: false, status: "processing" };
}

export async function processSubmission(submissionId: string): Promise<ProcessResult> {
  const supabase = db();
  const loaded = await supabase.schema("imd").from("setlist_submissions").select("*").eq("id", submissionId).single();
  if (loaded.error) throw new Error(`submission ${submissionId}: ${loaded.error.message}`);
  const sub = loaded.data as SubmissionRow;

  // 1. Read the post (text + images). Pasted text is kept as a fallback.
  if (sub.source_kind === "x" && sub.tweet_id && sub.source_url && (!sub.posted_at || sub.image_urls.length === 0)) {
    try {
      const post = await fetchXPost(sub.tweet_id, sub.source_url);
      sub.author_handle = post.authorHandle ?? sub.author_handle;
      sub.author_name = post.authorName;
      sub.posted_at = post.postedAt;
      sub.image_urls = post.imageUrls;
      if (!sub.raw_text || sub.raw_text.length < post.text.length) sub.raw_text = post.text;
      await supabase
        .schema("imd")
        .from("setlist_submissions")
        .update({
          author_handle: sub.author_handle,
          author_name: sub.author_name,
          posted_at: sub.posted_at,
          image_urls: sub.image_urls,
          raw_text: sub.raw_text,
          error: post.truncated ? "本文が途中で切れている可能性があります（長文ポスト）" : null,
        })
        .eq("id", sub.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!sub.raw_text) {
        await setPending(supabase, sub.id, "fetch_failed", { error: message });
        return { submissionId: sub.id, status: "pending", pendingReason: "fetch_failed", error: message };
      }
    }
  }

  const groups = await loadGroups(supabase);

  // 2. AI extraction (kept on the submission so a requeue does not pay twice).
  let extraction = sub.extraction;
  if (!extraction && !isOpenAiExtractionEnabled()) {
    await supabase
      .schema("imd")
      .from("setlist_submissions")
      .update({ status: "queued", pending_reason: null, updated_at: new Date().toISOString() })
      .eq("id", sub.id);
    return { submissionId: sub.id, status: "queued" };
  }
  if (!extraction) {
    try {
      extraction = await extractSetlist({
        text: sub.raw_text ?? "",
        imageUrls: sub.image_urls,
        postedAt: sub.posted_at,
        authorHandle: sub.author_handle,
        authorName: sub.author_name,
        groupNames: groups.map((g) => g.name_ja).filter((n): n is string => !!n),
      });
      await supabase.schema("imd").from("setlist_submissions").update({ extraction }).eq("id", sub.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await setPending(supabase, sub.id, "extraction_failed", { error: message });
      return { submissionId: sub.id, status: "pending", pendingReason: "extraction_failed", error: message };
    }
  }

  const performances = performancesOf(extraction);
  if (!extraction.is_setlist || performances.length === 0) {
    await setPending(supabase, sub.id, "no_setlist");
    return { submissionId: sub.id, status: "pending", pendingReason: "no_setlist" };
  }

  // 3. Which IMDB group?
  //    a) a group picked by hand, b) the group's registered official X account,
  //    c) a member/staff account learned before, d) for posts the operator sent,
  //    the group the AI picked from the IMDB list (or an exact name match).
  const byNorm = new Map<string, GroupRow>();
  const byExactName = new Map<string, GroupRow>();
  for (const g of groups) {
    const key = normalizeName(g.name_ja);
    if (key && !byNorm.has(key)) byNorm.set(key, g);
    if (g.name_ja) byExactName.set(g.name_ja, g);
  }
  const aiGroup =
    (extraction.imdb_group_name ? byExactName.get(extraction.imdb_group_name) : undefined) ??
    byNorm.get(normalizeName(extraction.imdb_group_name)) ??
    byNorm.get(normalizeName(extraction.performer_name)) ??
    null;

  const officialGroupId = await findGroupByHandle(supabase, sub.author_handle);
  const memberGroupId = officialGroupId ? null : await findGroupByMemberAccount(supabase, sub.author_handle);
  const trustedSender = sub.submitted_by === "owner";
  const groupId =
    sub.forced_group_id ?? officialGroupId ?? memberGroupId ?? (trustedSender && aiGroup ? aiGroup.id : null);

  if (!groupId) {
    const reason: PendingReason = aiGroup ? "unofficial_account" : "group_unresolved";
    await setPending(supabase, sub.id, reason, { candidate_group_id: aiGroup?.id ?? null });
    return { submissionId: sub.id, status: "pending", pendingReason: reason };
  }
  if (!officialGroupId) await rememberMemberAccount(supabase, sub.author_handle, groupId);
  const group = groups.find((g) => g.id === groupId) ?? null;

  // 4. TicketDive fills the date when the post has none (once for all shows).
  const ticketdive = extraction.event_date
    ? null
    : await findTicketDiveEvent(supabase, groupId, sub.posted_at).catch(() => null);

  // 5. One setlist per show (昼の部・夜の部 ...), never touching hand-fixed fields.
  const existing = await supabase
    .schema("imd")
    .from("setlists")
    .select("*")
    .eq("submission_id", sub.id);
  const existingByPart = new Map<number, SetlistRow>();
  for (const row of (existing.data ?? []) as Array<SetlistRow & { part_index: number }>) {
    existingByPart.set(row.part_index ?? 0, row);
  }
  if (!existingByPart.has(0) && sub.setlist_id) {
    const cur = await supabase.schema("imd").from("setlists").select("*").eq("id", sub.setlist_id).maybeSingle();
    if (cur.data) existingByPart.set(0, cur.data as SetlistRow);
  }

  const setlistIds: string[] = [];
  let songCount = 0;
  for (const [index, performance] of performances.entries()) {
    const setlist = existingByPart.get(index) ?? null;
    const locked = new Set(setlist?.locked_fields ?? []);
    const sources: Record<string, string> = { ...(setlist?.field_sources ?? {}) };
    const fields: Record<string, unknown> = {};
    const put = (field: "event_name" | "event_date" | "start_time" | "venue_name", value: string | null, source: string | null) => {
      if (locked.has(field)) return;
      fields[field] = value;
      if (value && source) sources[field] = source;
      else delete sources[field];
    };
    put("event_name", extraction.event_name, extraction.sources.event_name);
    put("event_date", extraction.event_date, extraction.sources.event_date);
    put("start_time", performance.start_time, extraction.sources.start_time);
    put("venue_name", extraction.venue_name, extraction.sources.venue_name);

    let ticketdiveUrl: string | null = null;
    if (ticketdive && !locked.has("event_date") && !fields.event_date) {
      ticketdiveUrl = ticketdive.eventUrl;
      put("event_date", ticketdive.eventDate, "ticketdive");
      if (!fields.event_name) put("event_name", ticketdive.eventName, "ticketdive");
      if (!fields.venue_name && ticketdive.venueName) put("venue_name", ticketdive.venueName, "ticketdive");
    }
    if (performance.label && !locked.has("event_name")) {
      const base = typeof fields.event_name === "string" ? fields.event_name : "";
      fields.event_name = base ? `${base}（${performance.label}）` : performance.label;
    }
    if (!locked.has("songs")) sources.songs = extraction.sources.songs ?? "text";
    if (!locked.has("costars") && extraction.costars.length > 0) sources.costars = extraction.sources.costars ?? "text";

    const record = {
      ...fields,
      group_id: locked.has("group_id") && setlist ? setlist.group_id : groupId,
      submission_id: sub.id,
      part_index: index,
      source_url: sub.source_url,
      source_tweet_id: sub.tweet_id,
      ...(ticketdiveUrl ? { ticketdive_event_url: ticketdiveUrl } : {}),
      field_sources: sources,
      updated_at: new Date().toISOString(),
    };

    let setlistId: string;
    if (setlist) {
      const up = await supabase.schema("imd").from("setlists").update(record).eq("id", setlist.id);
      if (up.error) throw new Error(`setlist update: ${up.error.message}`);
      setlistId = setlist.id;
    } else {
      const ins = await supabase.schema("imd").from("setlists").insert(record).select("id").single();
      if (ins.error) throw new Error(`setlist insert: ${ins.error.message}`);
      setlistId = ins.data.id as string;
    }
    setlistIds.push(setlistId);
    songCount += performance.songs.length;

    if (!locked.has("songs")) {
      await supabase.schema("imd").from("setlist_songs").delete().eq("setlist_id", setlistId);
      const songs = performance.songs.map((s, i) => ({
        setlist_id: setlistId,
        position: i + 1,
        title: s.title.trim(),
        kind: s.kind,
        is_encore: s.is_encore,
      }));
      const ins = await supabase.schema("imd").from("setlist_songs").insert(songs);
      if (ins.error) throw new Error(`songs insert: ${ins.error.message}`);
    }

    if (!locked.has("costars")) {
      await supabase.schema("imd").from("setlist_costars").delete().eq("setlist_id", setlistId);
      const own = normalizeName(group?.name_ja);
      const costars = extraction.costars
        .filter((name) => normalizeName(name) !== own)
        .map((name, i) => ({
          setlist_id: setlistId,
          position: i + 1,
          name,
          group_id: byNorm.get(normalizeName(name))?.id ?? null,
        }));
      if (costars.length > 0) {
        const ins = await supabase.schema("imd").from("setlist_costars").insert(costars);
        if (ins.error) throw new Error(`costars insert: ${ins.error.message}`);
      }
    }
  }

  // 6. Spotify links: exact (normalised) title matches only.
  let spotifyLinked = 0;
  try {
    await ensureSpotifyCatalog(supabase, groupId);
    for (const id of setlistIds) {
      const rpc = await supabase.schema("imd").rpc("setlist_match_spotify", { p_setlist_id: id });
      if (!rpc.error) spotifyLinked += Number(rpc.data ?? 0);
    }
  } catch (error) {
    console.error("[setlist] spotify", error);
  }

  await supabase
    .schema("imd")
    .from("setlist_submissions")
    .update({
      status: "published",
      pending_reason: null,
      setlist_id: setlistIds[0],
      updated_at: new Date().toISOString(),
    })
    .eq("id", sub.id);

  return {
    submissionId: sub.id,
    status: "published",
    setlistId: setlistIds[0],
    setlistCount: setlistIds.length,
    groupName: group?.name_ja ?? null,
    songs: songCount,
    spotifyLinked,
  };
}

/** Runs everything queued by imd.setlist_requeue_submission (cron or manual call). */
export async function processQueued(limit = 10) {
  const supabase = db();
  const res = await supabase
    .schema("imd")
    .from("setlist_submissions")
    .select("id")
    // queued: now. processing: only if stuck (e.g. the request timed out) for 5 minutes.
    .or(`status.eq.queued,and(status.eq.processing,updated_at.lt.${new Date(Date.now() - 5 * 60 * 1000).toISOString()})`)
    .order("created_at", { ascending: true })
    .limit(limit);
  const results: ProcessResult[] = [];
  for (const row of (res.data ?? []) as Array<{ id: string }>) {
    try {
      results.push(await processSubmission(row.id));
    } catch (error) {
      results.push({
        submissionId: row.id,
        status: "pending",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

/** Re-runs Spotify matching for recent setlists that still have songs without a link. */
export async function refreshSpotifyLinks(limit = 20) {
  const supabase = db();
  const res = await supabase
    .schema("imd")
    .from("setlists")
    .select("id,group_id")
    .order("updated_at", { ascending: false })
    .limit(limit);
  let linked = 0;
  for (const row of (res.data ?? []) as Array<{ id: string; group_id: string }>) {
    try {
      await ensureSpotifyCatalog(supabase, row.group_id);
      const rpc = await supabase.schema("imd").rpc("setlist_match_spotify", { p_setlist_id: row.id });
      linked += Number(rpc.data ?? 0);
    } catch (error) {
      console.error("[setlist] refresh spotify", row.id, error);
    }
  }
  return { setlists: res.data?.length ?? 0, linked };
}
