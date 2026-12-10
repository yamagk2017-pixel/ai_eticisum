import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyAnnouncement, japanDate, normalizeDate, normalizeHashtags, selectNextEvent, safeSourceUrl, loadDailyAnnouncement } from "../src/lib/imakite-daily-announcement.ts";
import { createClient } from "@supabase/supabase-js";

const now = new Date("2026-12-02T08:00:00Z");
const rows = () => Array.from({ length: 20 }, (_, i) => ({ snapshot_date: "2026-12-01", group_id: `group-${i}`, rank: i + 1, artist_name: i ? `グループ${i}` : "会心ノ一撃", score: i ? 40 - i : "54.755865631", latest_track_name: "I am" }));
const profile = { group_id: "group-0", hashtags: ["#会心ノ一撃"], source_url: "https://x.com/KISNnoichigeki/status/2127063378556604920", verified_at: now.toISOString(), locked: false };
const event = (date = "2026-12-04", source = "imdb") => ({ date, name: "マジックアワーイズライブ vo.4 -年末SP-", venue: "新宿Club SCIENCE", sourceUrl: "https://example.com/official-event", source, verifiedAt: now.toISOString(), endsAt: null });
const build = (extra = {}) => buildDailyAnnouncement({ rows: rows(), profile, imdbEvents: [event()], researchedEvents: [], officialLinks: [], now, ...extra });

test("produces exactly two posts, keeping snapshot date + 1 and the original TOP10 text", () => {
  const result = build();
  assert.equal(result.publicationDate, "2026-12-02");
  assert.equal(result.status, "ready");
  assert.match(result.post1, /12\/02付/);
  assert.match(result.post1, /会心ノ一撃（54\.8pt）/);
  assert.match(result.post1, /12月4日\(金\)『マジックアワーイズライブ vo\.4 -年末SP-』出演！\n#会心ノ一撃/);
  assert.doesNotMatch(result.post1, /\n#\n/);
  assert.equal(result.post2.split("\n").filter((line) => /^\d{2}\./.test(line)).length, 10);
  assert.match(result.post2, /10\. グループ9（31\.0pt）/);
  assert.equal("post3" in result, false);
});

test("uses IMDB first, falling back only when its events are unusable", () => {
  const researched = event("2026-12-03", "research");
  assert.equal(build({ researchedEvents: [researched] }).event.source, "imdb");
  assert.equal(build({ imdbEvents: [event("2026-11-30")], researchedEvents: [researched] }).event.source, "research");
});

test("excludes invalid dates, past dates, cancelled events, unsafe URLs and finished appearances", () => {
  const candidates = [event("2026-11-30"), event("2026-02-30"), { ...event(), name: "公演中止" }, { ...event(), name: "ライブ予定" },
    { ...event(), sourceUrl: "javascript:alert(1)" }, { ...event("2026-12-02"), endsAt: "2026-12-02T15:00:00+09:00" },
    event("2026-12-06"), event("2026-12-05")];
  assert.equal(selectNextEvent(candidates, "2026-12-02", now).date, "2026-12-05");
  assert.equal(normalizeDate("2026/2/3"), "2026-02-03");
  assert.equal(normalizeDate("2026-02-30"), null);
});

test("does not claim readiness when tags, next event, track or a current ranking are missing", () => {
  assert.equal(build({ profile: null, imdbEvents: [] }).issues.length, 2);
  assert.equal(build({ profile: { ...profile, group_id: "another-group" } }).status, "needs_review");
  assert.equal(build({ now: new Date("2026-12-03T00:00:00Z") }).status, "needs_review");
  const missingTrack = rows(); missingTrack[0].latest_track_name = null;
  assert.equal(build({ rows: missingTrack }).status, "needs_review");
});

test("generates same-day announcements without requiring an end time", () => {
  for (const source of ["imdb", "research"]) {
    const sameDay = event("2026-12-02", source);
    const result = build({ imdbEvents: source === "imdb" ? [sameDay] : [], researchedEvents: source === "research" ? [sameDay] : [] });
    assert.equal(result.status, "ready");
    assert.deepEqual(result.issues, []);
    assert.equal(result.event.endsAt, null);
    assert.match(result.post1, /12月2日\(水\)『マジックアワーイズライブ vo\.4 -年末SP-』出演！/);
  }
  assert.equal(build({ imdbEvents: [{ ...event("2026-12-02"), endsAt: "2026-12-02T23:00:00+09:00" }] }).status, "ready");
});

test("fails on incomplete, duplicated, mixed-day or nonfinite rankings", () => {
  assert.throws(() => build({ rows: rows().slice(0, 19) }), /20件/);
  const duplicate = rows(); duplicate[1].rank = 1;
  assert.throws(() => build({ rows: duplicate }), /20件/);
  const mixed = rows(); mixed[1].snapshot_date = "2026-11-30";
  assert.throws(() => build({ rows: mixed }), /20件/);
  const invalid = rows(); invalid[0].score = "broken";
  assert.throws(() => build({ rows: invalid }), /20件/);
  const missing = rows(); missing[0].score = null;
  assert.throws(() => build({ rows: missing }), /20件/);
});

test("handles Japan's date boundary and year rollover independently of host timezone", () => {
  assert.equal(japanDate(new Date("2026-12-01T15:00:00Z")), "2026-12-02");
  const yearEnd = rows().map((row) => ({ ...row, snapshot_date: "2026-12-31" }));
  assert.equal(build({ rows: yearEnd }).publicationDate, "2027-01-01");
});

test("requires actual tags and safe HTTPS evidence URLs", () => {
  assert.deepEqual(normalizeHashtags("＃会心ノ一撃 #会心ノ一撃 #kaishin"), ["#会心ノ一撃", "#kaishin"]);
  for (const input of ["", "#", "#1234", "会心ノ一撃", "#tag!", ["#ok", "invalid"]]) assert.throws(() => normalizeHashtags(input));
  assert.equal(safeSourceUrl("https://user:password@example.com"), null);
  assert.equal(safeSourceUrl("http://example.com"), null);
});

test("loads IMDB and group-specific facts without writes, returning saved edits separately", async () => {
  const calls = [];
  const db = createClient("https://announcement-test.supabase.co", "test-key", {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const url = new URL(input); calls.push({ table: url.pathname.split("/").at(-1), params: url.searchParams, method: init.method });
      const table = calls.at(-1).table;
      if (table === "daily_top20") return Response.json(url.searchParams.get("select") === "snapshot_date" ? [{ snapshot_date: "2026-12-01" }] : rows());
      if (table === "group_announcement_profiles") return Response.json([profile]);
      if (table === "events") return Response.json([{ event_date: "2026/12/4", event_name: event().name, event_url: event().sourceUrl }]);
      if (table === "announcement_event_research") return Response.json([]);
      if (table === "external_ids") return Response.json([{ service: "website", url: "https://kaishinnoichigeki.com/" }]);
      if (table === "daily_announcements") return Response.json([{ post1: "手動修正済み", post2: "リプライ", announcement: build(), updated_at: now.toISOString() }]);
      throw new Error(`Unexpected table ${table}`);
    } },
  });
  const result = await loadDailyAnnouncement(db, undefined, now);
  assert.equal(result.saved.post1, "手動修正済み");
  assert.match(result.generated.post1, /会心ノ一撃/);
  assert.equal(result.generated.event.source, "imdb");
  assert(calls.every((call) => call.method === "GET"));
  for (const call of calls.filter((call) => ["events", "group_announcement_profiles", "external_ids", "announcement_event_research"].includes(call.table))) {
    assert.equal(call.params.get("group_id"), "eq.group-0");
  }
});
