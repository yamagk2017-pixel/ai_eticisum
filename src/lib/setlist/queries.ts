import { createServerClient } from "@/lib/supabase/server";

export type SetlistSong = {
  position: number;
  title: string;
  kind: "song" | "se" | "mc" | "other";
  is_encore: boolean;
  spotify_track_id: string | null;
  /** 0-based index into SetlistDetail.sections (0 when the setlist has no sections). */
  section: number;
};

/** One stage of the group within the event (e.g. 1回目のライブ / 2回目のライブ). */
export type SetlistSection = { label: string | null; start_time: string | null; venue_name: string | null };

export type SetlistCostar = { position: number; name: string; group_id: string | null };

export type SetlistGroup = { id: string; name_ja: string | null; slug: string | null; artist_image_url?: string | null };

export type SetlistSummary = {
  id: string;
  event_name: string | null;
  event_date: string | null;
  start_time: string | null;
  venue_name: string | null;
  created_at: string;
  group: SetlistGroup | null;
  song_count: number;
};

export type SetlistDetail = SetlistSummary & {
  source_url: string | null;
  source_tweet_id: string | null;
  /** null = one setlist without stage headings. */
  sections: SetlistSection[] | null;
  songs: SetlistSong[];
  costars: Array<SetlistCostar & { group: SetlistGroup | null }>;
};

const SUMMARY_SELECT =
  "id,event_name,event_date,start_time,venue_name,created_at,group:groups(id,name_ja,slug,artist_image_url),songs:setlist_songs(count)";

type RawSummary = Omit<SetlistSummary, "song_count" | "group"> & {
  group: SetlistGroup | SetlistGroup[] | null;
  songs: Array<{ count: number }> | null;
};

function one<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function toSummary(row: RawSummary): SetlistSummary {
  return {
    id: row.id,
    event_name: row.event_name,
    event_date: row.event_date,
    start_time: row.start_time,
    venue_name: row.venue_name,
    created_at: row.created_at,
    group: one(row.group),
    song_count: row.songs?.[0]?.count ?? 0,
  };
}

function client() {
  return createServerClient();
}

export async function listSetlists(options: { groupId?: string; limit?: number } = {}) {
  let query = client()
    .schema("imd")
    .from("setlists")
    .select(SUMMARY_SELECT)
    .eq("is_published", true)
    .order("event_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 60);
  if (options.groupId) query = query.eq("group_id", options.groupId);
  const res = await query;
  if (res.error) throw new Error(res.error.message);
  return ((res.data ?? []) as unknown as RawSummary[]).map(toSummary);
}

export async function getSetlist(id: string): Promise<SetlistDetail | null> {
  const res = await client()
    .schema("imd")
    .from("setlists")
    .select(
      `${SUMMARY_SELECT},source_url,source_tweet_id,sections,` +
        "song_rows:setlist_songs(position,title,kind,is_encore,spotify_track_id,section)," +
        "costar_rows:setlist_costars(position,name,group_id,group:groups(id,name_ja,slug))",
    )
    .eq("id", id)
    .eq("is_published", true)
    .maybeSingle();
  if (res.error) throw new Error(res.error.message);
  if (!res.data) return null;
  const row = res.data as unknown as RawSummary & {
    source_url: string | null;
    source_tweet_id: string | null;
    sections: SetlistSection[] | null;
    song_rows: SetlistSong[] | null;
    costar_rows: Array<SetlistCostar & { group: SetlistGroup | SetlistGroup[] | null }> | null;
  };
  return {
    ...toSummary(row),
    source_url: row.source_url,
    source_tweet_id: row.source_tweet_id,
    sections: Array.isArray(row.sections) && row.sections.length > 0 ? row.sections : null,
    songs: [...(row.song_rows ?? [])].sort((a, b) => a.position - b.position),
    costars: [...(row.costar_rows ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ ...c, group: one(c.group) })),
  };
}

export async function getGroupBySlug(slug: string) {
  const res = await client()
    .schema("imd")
    .from("groups")
    .select("id,name_ja,slug")
    .ilike("slug", slug)
    .maybeSingle();
  if (res.error) throw new Error(res.error.message);
  return (res.data as SetlistGroup | null) ?? null;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function formatEventDate(date: string | null, time?: string | null) {
  if (!date) return null;
  const [y, m, d] = date.split("-").map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}年${m}月${d}日（${wd}）${time ? ` ${time}開演` : ""}`;
}
