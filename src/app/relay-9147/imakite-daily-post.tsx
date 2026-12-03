"use client";

import { useEffect, useRef, useState } from "react";
import type { DailyAnnouncement } from "@/lib/imakite-daily-announcement";

type Result = {
  generated: DailyAnnouncement; latestDate: string;
  saved: { post1: string; post2: string; announcement: DailyAnnouncement; updated_at: string } | null;
};
const endpoint = "/relay-9147/imakite-daily-announcement";
const field = "w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel)] p-3 text-sm";
const button = "rounded-full border border-[var(--ui-border)] px-4 py-2 text-xs font-semibold disabled:opacity-50";

export function ImakiteDailyPost() {
  const [result, setResult] = useState<Result | null>(null);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [posts, setPosts] = useState({ post1: "", post2: "" });
  const [hashtags, setHashtags] = useState("");
  const [tagSource, setTagSource] = useState("");
  const [eventName, setEventName] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [eventSource, setEventSource] = useState("");
  const [venue, setVenue] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const requestId = useRef(0);

  function apply(value: Result) {
    setResult(value); setDate(value.generated.snapshotDate);
    setPosts({ post1: value.saved?.post1 ?? value.generated.post1, post2: value.saved?.post2 ?? value.generated.post2 });
    setHashtags(value.generated.hashtags.join(" ")); setTagSource(value.generated.profile?.source_url ?? "");
    setEventName(""); setEventDate(""); setEventSource(""); setVenue(""); setEventEnd("");
  }

  async function request(action?: string, extra: Record<string, unknown> = {}, targetDate?: string, signal?: AbortSignal) {
    const id = ++requestId.current;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(action ? endpoint : `${endpoint}${targetDate ? `?date=${encodeURIComponent(targetDate)}` : ""}`, {
        cache: "no-store", signal,
        ...(action ? { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, date: targetDate ?? date, groupId: result?.generated.groupId,
            basePost1: result?.generated.post1, basePost2: result?.generated.post2, ...extra }) } : {}),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "取得・保存に失敗しました。");
      if (signal?.aborted || id !== requestId.current) return;
      apply(body as Result);
      if (action) setNotice(action === "save-draft" ? "編集した2件の本文を保存しました。" : "最新の情報で2件の本文を生成・保存しました。");
    } catch (err) {
      if (!signal?.aborted && id === requestId.current) setError(err instanceof Error ? err.message : "取得に失敗しました。");
    } finally { if (!signal?.aborted && id === requestId.current) setBusy(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    const id = ++requestId.current;
    void fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "取得に失敗しました。");
      if (!controller.signal.aborted && id === requestId.current) apply(body as Result);
    }).catch((err: unknown) => {
      if (!controller.signal.aborted && id === requestId.current) setError(err instanceof Error ? err.message : "取得に失敗しました。");
    }).finally(() => {
      if (!controller.signal.aborted && id === requestId.current) setBusy(false);
    });
    return () => controller.abort();
    // Initial load uses the latest available ranking; subsequent loads are explicit.
  }, []);

  async function copy(key: "post1" | "post2") {
    try { await navigator.clipboard.writeText(posts[key]); setNotice(`${key === "post1" ? "1" : "2"}ツイート目をコピーしました。`); }
    catch { setError("コピーできませんでした。本文を選択してコピーしてください。"); }
  }

  const announcement = result?.generated;
  const staleSaved = result?.saved && (result.saved.announcement.post1 !== announcement?.post1 || result.saved.announcement.post2 !== announcement?.post2);
  const dirty = result && (posts.post1 !== (result.saved?.post1 ?? announcement?.post1) || posts.post2 !== (result.saved?.post2 ?? announcement?.post2));
  const selectionChanged = !!announcement && date !== announcement.snapshotDate;

  return (
    <section aria-labelledby="daily-post-heading" className="mt-6 border-t border-[var(--ui-border)] pt-6">
      <h3 id="daily-post-heading" className="text-base font-semibold">イマキテランキング デイリー X告知文</h3>
      <p className="mt-2 text-xs text-[var(--ui-text-muted)]">集計日の翌日を告知日として、IMDBの次回イベントとグループ用ハッシュタグから2件の本文を生成します。</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">集計日<input aria-label="デイリー告知の集計日" type="date" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)} className={`${field} mt-1`} /></label>
        <button type="button" disabled={busy || !date} className={button} onClick={() => void request(undefined, {}, date)}>選択日を取得</button>
        <button type="button" disabled={busy} className={button} onClick={() => void request()}>最新日を取得</button>
        <button type="button" disabled={busy || !announcement || selectionChanged} className={button} onClick={() => void request("generate")}>告知文を再生成して保存</button>
      </div>
      <div aria-live="polite" className="mt-3 space-y-2 text-sm">
        {busy && <p>データを取得・生成中...</p>}
        {error && <p role="alert" className="text-red-600">{error}</p>}
        {notice && <p>{notice}</p>}
        {selectionChanged && <p>日付を変更しました。「選択日を取得」を押してください。</p>}
      </div>
      {announcement && <>
        <div className="mt-4 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel-soft)] p-4 text-sm">
          <p className="font-semibold">{announcement.publicationDate}付 ／ 第1位 {announcement.groupName}（{announcement.score}pt）</p>
          <p className="mt-1">{announcement.status === "ready" && !staleSaved ? "情報確認済み・本文生成可能" : "要確認"} ／ {result?.saved ? "本文保存済み" : "本文未保存"}{dirty ? "・未保存の編集あり" : ""}</p>
          {announcement.issues.map((issue) => <p key={issue} className="mt-2 text-amber-700 dark:text-amber-300">{issue}</p>)}
          {staleSaved && <p className="mt-2 text-amber-700 dark:text-amber-300">保存済み本文の生成元と最新情報が異なります。再生成前に編集中の内容を確認してください。</p>}
          {announcement.event && <p className="mt-2">次回イベント：{announcement.event.date}「{announcement.event.name}」 ／ {announcement.event.source === "imdb" ? "IMDB" : "公式情報で補完"} <a className="underline" href={announcement.event.sourceUrl} target="_blank" rel="noreferrer">確認元</a></p>}
          {announcement.profile && <p className="mt-2">ハッシュタグ：{announcement.hashtags.join(" ")} ／ {announcement.profile.locked ? "手動で固定済み" : "公式情報から確認"} <a className="underline" href={announcement.profile.source_url} target="_blank" rel="noreferrer">確認元</a></p>}
          <div className="mt-2 flex flex-wrap gap-3">{announcement.officialLinks.map((link) => <a key={`${link.service}:${link.url}`} href={link.url} target="_blank" rel="noreferrer" className="underline">公式 {link.service}</a>)}</div>
        </div>

        <details className="mt-4 rounded-xl border border-[var(--ui-border)] p-4" open={!announcement.hashtags.length || !announcement.event}>
          <summary className="cursor-pointer text-sm font-semibold">ハッシュタグ・公式イベント情報の登録</summary>
          <p className="mt-2 text-xs text-[var(--ui-text-muted)]">未登録の情報を公式ページで確認して保存します。保存すると本文を再生成します。</p>
          <fieldset disabled={busy || selectionChanged} className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">グループ用ハッシュタグ<input aria-label="グループ用ハッシュタグ" value={hashtags} onChange={(e) => setHashtags(e.target.value)} className={`${field} mt-1`} placeholder="#グループ名" /></label>
            <label className="text-sm">タグの確認元URL<input aria-label="タグの確認元URL" type="url" value={tagSource} onChange={(e) => setTagSource(e.target.value)} className={`${field} mt-1`} /></label>
            <div className="sm:col-span-2"><button type="button" className={button} disabled={!hashtags.trim() || !tagSource.trim()} onClick={() => void request("save-profile", { hashtags, sourceUrl: tagSource })}>タグを固定保存して再生成</button></div>
            <label className="text-sm">イベント開催日<input aria-label="イベント開催日" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm">イベント正式名称<input aria-label="イベント正式名称" value={eventName} onChange={(e) => setEventName(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm">会場（任意）<input aria-label="イベント会場" value={venue} onChange={(e) => setVenue(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm">イベントの確認元URL<input aria-label="イベントの確認元URL" type="url" value={eventSource} onChange={(e) => setEventSource(e.target.value)} className={`${field} mt-1`} /></label>
            <label className="text-sm">出演終了日時（日本時間・任意）<input aria-label="出演終了日時" type="datetime-local" value={eventEnd} onChange={(e) => setEventEnd(e.target.value)} className={`${field} mt-1`} /></label>
            <div className="self-end"><button type="button" className={button} disabled={!eventDate || !eventName.trim() || !eventSource.trim()} onClick={() => void request("save-event", { eventName, eventDate, venue, sourceUrl: eventSource, endsAt: eventEnd ? `${eventEnd}:00+09:00` : null })}>補完イベントを保存して再生成</button></div>
          </fieldset>
        </details>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          {(["post1", "post2"] as const).map((key, index) => <article key={key}>
            <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">{index + 1}ツイート目（{index === 0 ? "1位発表・イベント情報" : "1ツイート目へのリプライ"}）</h4><button type="button" className={button} disabled={busy || selectionChanged} onClick={() => void copy(key)}>本文をコピー</button></div>
            <textarea aria-label={`${index + 1}ツイート目の本文`} value={posts[key]} disabled={busy || selectionChanged} onChange={(e) => setPosts((prev) => ({ ...prev, [key]: e.target.value }))} rows={20} className={`${field} mt-3 leading-relaxed`} />
          </article>)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={busy || selectionChanged || !posts.post1.trim() || !posts.post2.trim()} onClick={() => void request("save-draft", posts)}>2件の本文を保存</button><p className="text-xs text-[var(--ui-text-muted)]">2ツイート目は1ツイート目へのリプライ用です。Xで送信前に本文と文字数を確認してください。</p></div>
      </>}
    </section>
  );
}
