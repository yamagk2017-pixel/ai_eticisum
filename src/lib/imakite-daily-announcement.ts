import type { SupabaseClient } from "@supabase/supabase-js";

export type RankingRow = {
  snapshot_date: string; group_id: string; rank: number; artist_name: string;
  score: number | string; latest_track_name: string | null;
};
export type HashtagProfile = {
  group_id: string; hashtags: string[]; source_url: string;
  verified_at: string; locked: boolean;
};
export type AnnouncementEvent = {
  date: string; name: string; venue: string | null; sourceUrl: string;
  source: "imdb" | "research"; verifiedAt: string | null; endsAt: string | null;
};
export type DailyAnnouncement = {
  snapshotDate: string; publicationDate: string; groupId: string; groupName: string;
  score: string; trackName: string | null; hashtags: string[];
  profile: HashtagProfile | null; event: AnnouncementEvent | null;
  officialLinks: Array<{ service: string; url: string }>;
  issues: string[]; status: "ready" | "needs_review";
  post1: string; post2: string; generatedAt: string;
};

export function japanDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
}

export function normalizeDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return null;
  const result = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const date = new Date(`${result}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === result ? result : null;
}

export function safeSourceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function normalizeHashtags(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\s+/u) : [];
  const tags = [...new Set(raw.filter((tag): tag is string => typeof tag === "string")
    .map((tag) => tag.trim().replace(/^＃/u, "#")).filter(Boolean))];
  if (!tags.length || tags.length > 5 || tags.some((tag) =>
    tag.length > 80 || !/^#[\p{L}\p{M}\p{N}_]+$/u.test(tag) || !/[\p{L}_]/u.test(tag))) {
    throw new Error("ハッシュタグは # で始まるグループ用タグを1〜5件指定してください。");
  }
  return tags;
}

export function formatEventLine(event: AnnouncementEvent) {
  const date = new Date(`${event.date}T00:00:00+09:00`);
  const weekday = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", weekday: "short" }).format(date);
  return `${Number(event.date.slice(5, 7))}月${Number(event.date.slice(8, 10))}日(${weekday})『${event.name}』出演！`;
}

export function selectNextEvent(events: AnnouncementEvent[], fromDate: string, now = new Date()) {
  return events.filter((event) => normalizeDate(event.date) && event.date >= fromDate &&
    event.name.trim() && !/[\r\n]/u.test(event.name) &&
    !/中止|延期|キャンセル|見送り|予定未定|詳細未定|^(?:ライブ|公演|イベント)(?:予定)?$/u.test(event.name) && safeSourceUrl(event.sourceUrl) &&
    (!event.endsAt || (Number.isFinite(Date.parse(event.endsAt)) && Date.parse(event.endsAt) > now.getTime())))
    .sort((a, b) => a.date.localeCompare(b.date) ||
      (a.endsAt ?? "9999").localeCompare(b.endsAt ?? "9999"))[0] ?? null;
}

export function buildDailyAnnouncement(input: {
  rows: RankingRow[]; profile: HashtagProfile | null; imdbEvents: AnnouncementEvent[];
  researchedEvents: AnnouncementEvent[]; officialLinks: DailyAnnouncement["officialLinks"];
  now?: Date;
}): DailyAnnouncement {
  const now = input.now ?? new Date();
  const rows = input.rows.slice().sort((a, b) => a.rank - b.rank);
  if (rows.length !== 20 || rows.some((row, index) => row.rank !== index + 1 ||
    !row.group_id || !row.artist_name.trim() ||
    (typeof row.score !== "number" && typeof row.score !== "string") ||
    (typeof row.score === "string" && !row.score.trim()) || !Number.isFinite(Number(row.score))) ||
    new Set(rows.map((row) => row.group_id)).size !== 20 ||
    rows.some((row) => row.snapshot_date !== rows[0].snapshot_date)) {
    throw new Error("ランキング20件が揃っていないため、告知文を生成できません。");
  }
  const top = rows[0];
  if (!normalizeDate(top.snapshot_date)) throw new Error("集計日が不正です。");
  const publicationDate = new Date(Date.parse(`${top.snapshot_date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const today = japanDate(now);
  const fromDate = today > publicationDate ? today : publicationDate;
  const event = selectNextEvent(input.imdbEvents, fromDate, now) ?? selectNextEvent(input.researchedEvents, fromDate, now);
  const profile = input.profile?.group_id === top.group_id ? input.profile : null;
  let hashtags: string[] = [];
  try { if (profile && safeSourceUrl(profile.source_url)) hashtags = normalizeHashtags(profile.hashtags); } catch { /* Show as needs review. */ }
  const issues: string[] = [];
  if (publicationDate !== today) issues.push(`告知日は${publicationDate}です。今日（${today}）のランキングではありません。`);
  if (!hashtags.length) issues.push("グループ用ハッシュタグが未確認です。公式情報を調べて保存してください。");
  if (!event) issues.push("次回イベントが未確認です。公式情報を調べて保存してください。");
  if (event?.date === today && !event.endsAt) issues.push("当日のイベントですが終了時刻が不明です。出演が終了していないか確認してください。");
  if (!top.latest_track_name?.trim()) issues.push("最新曲名が未登録です。");
  const displayDate = `${publicationDate.slice(5, 7)}/${publicationDate.slice(8, 10)}`;
  const extra = [event ? formatEventLine(event) : null, hashtags.length ? hashtags.join(" ") : null].filter(Boolean).join("\n");
  const score = Number(top.score).toFixed(1);
  const post1 = `🏆 ${displayDate}付 #イマキテランキング 第1位は…\n\n${top.artist_name}（${score}pt）‼️\n${top.latest_track_name?.trim() ? `💿 最新曲「${top.latest_track_name.trim()}」が #Spotify で配信中！\n` : ""}${extra ? `\n${extra}\n` : ""}\n🧠イマキテランキングは、Spotify公式データに基づいて「人気度」や「フォロワー数」などを毎日集計。リアルタイムな勢いに注目した「イマキテる」アイドルを可視化するチャートです。\n👇その他の順位はリプへ`;
  const lines = rows.slice(0, 10).map((row) => `${String(row.rank).padStart(2, "0")}. ${row.artist_name}（${Number(row.score).toFixed(1)}pt）`).join("\n");
  const post2 = `📊 ${displayDate}付 #イマキテランキング TOP20\n\n${lines}\n\n🎧 以下、20位までのアイドルの最新曲が試聴できます👇\nhttps://www.musicite.net/imakite`;
  return { snapshotDate: top.snapshot_date, publicationDate, groupId: top.group_id, groupName: top.artist_name,
    score, trackName: top.latest_track_name, hashtags, profile, event, officialLinks: input.officialLinks,
    issues, status: issues.length ? "needs_review" : "ready", post1, post2, generatedAt: now.toISOString() };
}

function check(error: { message: string } | null, label: string) {
  if (error) throw new Error(`${label}: ${error.message}`);
}

export async function loadDailyAnnouncement(client: SupabaseClient, snapshotDate?: string, now = new Date()) {
  const latest = await client.schema("ihc").from("daily_top20").select("snapshot_date")
    .order("snapshot_date", { ascending: false }).limit(1).maybeSingle();
  check(latest.error, "最新集計日");
  const selectedDate = snapshotDate ?? latest.data?.snapshot_date;
  if (!selectedDate) throw new Error("ランキングデータがありません。");
  if (!normalizeDate(selectedDate)) throw new Error("集計日が不正です。");
  const ranking = await client.schema("ihc").from("daily_top20")
    .select("snapshot_date,group_id,rank,artist_name,score,latest_track_name")
    .eq("snapshot_date", selectedDate).order("rank");
  check(ranking.error, "ランキング");
  const rows = (ranking.data ?? []) as RankingRow[];
  const groupId = rows.find((row) => row.rank === 1)?.group_id;
  if (!groupId) throw new Error("1位のグループが見つかりません。");
  const [profile, events, research, links, saved] = await Promise.all([
    client.schema("imd").from("group_announcement_profiles").select("group_id,hashtags,source_url,verified_at,locked").eq("group_id", groupId).maybeSingle(),
    client.from("events").select("event_name,event_date,venue_name,event_url,updated_at").eq("group_id", groupId),
    client.schema("ihc").from("announcement_event_research").select("event_name,event_date,venue_name,source_url,ends_at,verified_at").eq("group_id", groupId).gte("event_date", japanDate(now)),
    client.schema("imd").from("external_ids").select("service,url").eq("group_id", groupId).in("service", ["website", "schedule", "x", "twitter"]),
    client.schema("ihc").from("daily_announcements").select("post1,post2,announcement,updated_at").eq("snapshot_date", selectedDate).maybeSingle(),
  ]);
  for (const [name, result] of [["ハッシュタグ", profile], ["IMDBイベント", events], ["補完イベント", research], ["公式リンク", links], ["保存済み本文", saved]] as const) check(result.error, name);
  const imdbEvents: AnnouncementEvent[] = (events.data ?? []).flatMap((row) => {
    const date = normalizeDate(row.event_date); const sourceUrl = safeSourceUrl(row.event_url);
    return date && sourceUrl ? [{ date, name: row.event_name ?? "", venue: row.venue_name, sourceUrl, source: "imdb" as const, verifiedAt: row.updated_at, endsAt: null }] : [];
  });
  const researchedEvents: AnnouncementEvent[] = (research.data ?? []).map((row) => ({
    date: row.event_date, name: row.event_name, venue: row.venue_name, sourceUrl: row.source_url,
    source: "research", verifiedAt: row.verified_at, endsAt: row.ends_at,
  }));
  const generated = buildDailyAnnouncement({ rows, profile: profile.data as HashtagProfile | null, imdbEvents, researchedEvents,
    officialLinks: (links.data ?? []).flatMap((row) => {
      const url = safeSourceUrl(row.url); return url ? [{ service: row.service, url }] : [];
    }), now });
  // Saved manual edits are returned separately; never silently replace them on page load.
  return { generated, saved: saved.data, latestDate: latest.data?.snapshot_date ?? selectedDate };
}

export async function saveDailyAnnouncement(client: SupabaseClient, announcement: DailyAnnouncement, drafts?: { post1: string; post2: string }) {
  const post1 = drafts?.post1 ?? announcement.post1; const post2 = drafts?.post2 ?? announcement.post2;
  if (![post1, post2].every((text) => typeof text === "string" && text.trim() && text.length <= 25000)) throw new Error("投稿文が空、または長すぎます。");
  const result = await client.schema("ihc").from("daily_announcements").upsert({
    snapshot_date: announcement.snapshotDate, group_id: announcement.groupId, announcement,
    post1, post2, generated_at: announcement.generatedAt, updated_at: new Date().toISOString(),
  }, { onConflict: "snapshot_date" });
  check(result.error, "告知文の保存");
}
