import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { japanDate, loadDailyAnnouncement, normalizeDate, normalizeHashtags, safeSourceUrl, saveDailyAnnouncement } from "@/lib/imakite-daily-announcement";

const headers = { "Cache-Control": "private, no-store" };
const client = () => createServerClient({ requireServiceRole: true, noStore: true });

export async function GET(request: NextRequest) {
  const date = request.nextUrl.searchParams.get("date") ?? undefined;
  if (date && !normalizeDate(date)) return NextResponse.json({ error: "集計日が不正です。" }, { status: 400, headers });
  try { return NextResponse.json(await loadDailyAnnouncement(client(), date), { headers }); }
  catch (error) {
    console.error("[imakite/daily-announcement]", error);
    return NextResponse.json({ error: "告知文を取得できませんでした。ランキングと保存先を確認してください。" }, { status: 500, headers });
  }
}

// All methods live under the console's existing Basic authentication boundary.
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== request.nextUrl.origin) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({ error: "この画面から操作してください。" }, { status: 403, headers });
  }
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    body = value as Record<string, unknown>;
  } catch { return NextResponse.json({ error: "入力内容が不正です。" }, { status: 400, headers }); }
  const date = typeof body.date === "string" ? normalizeDate(body.date) : null;
  if (!date) return NextResponse.json({ error: "集計日を指定してください。" }, { status: 400, headers });
  if (!["generate", "save-draft", "save-profile", "save-event"].includes(String(body.action))) {
    return NextResponse.json({ error: "操作が不正です。" }, { status: 400, headers });
  }
  try {
    const db = client();
    const { generated } = await loadDailyAnnouncement(db, date);
    if (body.groupId !== generated.groupId) {
      return NextResponse.json({ error: "1位のグループが更新されています。再取得して確認してください。" }, { status: 409, headers });
    }
    if (body.action === "save-draft" && (body.basePost1 !== generated.post1 || body.basePost2 !== generated.post2)) {
      return NextResponse.json({ error: "生成元が更新されています。再取得して本文を確認してください。" }, { status: 409, headers });
    }
    if (body.action === "save-profile") {
      const hashtags = normalizeHashtags(body.hashtags);
      const sourceUrl = safeSourceUrl(body.sourceUrl);
      if (!sourceUrl) return NextResponse.json({ error: "確認元のHTTPS URLを指定してください。" }, { status: 400, headers });
      const researched = body.mode === "research";
      const profile = { group_id: generated.groupId, hashtags, source_url: sourceUrl,
        verified_at: new Date().toISOString(), updated_at: new Date().toISOString(), locked: !researched };
      // Research cannot overwrite a manually fixed value, including during a race.
      if (researched) {
        const insert = await db.schema("imd").from("group_announcement_profiles")
          .upsert(profile, { onConflict: "group_id", ignoreDuplicates: true });
        if (insert.error) throw insert.error;
        const update = await db.schema("imd").from("group_announcement_profiles")
          .update(profile).eq("group_id", generated.groupId).eq("locked", false);
        if (update.error) throw update.error;
      } else {
        const result = await db.schema("imd").from("group_announcement_profiles").upsert(profile, { onConflict: "group_id" });
        if (result.error) throw result.error;
      }
    }
    if (body.action === "save-event") {
      const eventDate = normalizeDate(body.eventDate); const sourceUrl = safeSourceUrl(body.sourceUrl);
      const name = typeof body.eventName === "string" ? body.eventName.trim() : "";
      const venue = typeof body.venue === "string" ? body.venue.trim() : "";
      const endsAt = typeof body.endsAt === "string" && body.endsAt ? body.endsAt : null;
      if (!eventDate || eventDate < japanDate() || !sourceUrl || !name || name.length > 250 ||
        /[\r\n]|中止|延期|キャンセル|見送り|詳細未定|^(?:ライブ|公演|イベント)(?:予定)?$/u.test(name) || venue.length > 250 ||
        (endsAt && (!Number.isFinite(Date.parse(endsAt)) || !/(Z|[+-]\d{2}:\d{2})$/u.test(endsAt) ||
          japanDate(new Date(endsAt)) !== eventDate || Date.parse(endsAt) <= Date.now()))) {
        return NextResponse.json({ error: "開催日・正式名称・確認元URL・終了日時を確認してください。過去や中止のイベントは保存できません。" }, { status: 400, headers });
      }
      const result = await db.schema("ihc").from("announcement_event_research").upsert({
        group_id: generated.groupId, event_date: eventDate, event_name: name, venue_name: venue || null,
        source_url: sourceUrl, ends_at: endsAt, verified_at: new Date().toISOString(),
      }, { onConflict: "group_id,event_date,event_name" });
      if (result.error) throw result.error;
    }
    const fresh = await loadDailyAnnouncement(db, date);
    if (fresh.generated.groupId !== generated.groupId || (body.action === "save-draft" &&
      (body.basePost1 !== fresh.generated.post1 || body.basePost2 !== fresh.generated.post2))) {
      return NextResponse.json({ error: "処理中に生成元が更新されました。再取得して確認してください。" }, { status: 409, headers });
    }
    if (body.action === "save-draft") {
      if (typeof body.post1 !== "string" || typeof body.post2 !== "string") {
        return NextResponse.json({ error: "2件の投稿文を指定してください。" }, { status: 400, headers });
      }
      await saveDailyAnnouncement(db, fresh.generated, { post1: body.post1, post2: body.post2 });
    } else await saveDailyAnnouncement(db, fresh.generated);
    return NextResponse.json(await loadDailyAnnouncement(db, date), { headers });
  } catch (error) {
    console.error("[imakite/daily-announcement]", error);
    const validation = error instanceof Error && /ハッシュタグは|投稿文が/u.test(error.message);
    return NextResponse.json({ error: validation
      ? error.message : "保存・生成に失敗しました。内容を再取得して確認してください。" }, { status: validation ? 400 : 500, headers });
  }
}
