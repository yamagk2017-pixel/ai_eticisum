"use client";

import Link from "next/link";
import { useState } from "react";
import { ImakiteDailyPost } from "./imakite-daily-post";
import { ImakitePlaylistPost } from "./imakite-playlist-post";

export function ImakitePanel() {
  const [capturing, setCapturing] = useState(false);
  const [captureMessage, setCaptureMessage] = useState("");
  async function captureImages() {
    setCapturing(true); setCaptureMessage("");
    try {
      const response = await fetch("/api/imakite/capture", { method: "POST" });
      const body = await response.json() as { ok?: boolean; files?: string[]; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error ?? "キャプチャの生成に失敗しました。");
      setCaptureMessage(`キャプチャ生成完了。${body.files?.join(" / ") ?? ""}`);
    } catch (error) { setCaptureMessage(error instanceof Error ? error.message : "キャプチャの生成に失敗しました。"); }
    finally { setCapturing(false); }
  }
  return (
    <section className="rounded-3xl border border-[var(--ui-border)] bg-[var(--ui-panel)] p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold">IMAKITE 管理</h2><p className="mt-1 text-xs text-[var(--ui-text-subtle)]">集計済みランキングから告知文を生成します（集計生成は別ジョブ）。</p></div>
        <div className="flex flex-wrap gap-2">
          <Link href="/relay-9147/imakite/releases" className="rounded-full border border-[var(--ui-border)] px-3 py-1 text-xs">毎週の追加曲・選曲根拠</Link>
          <Link href="/imakite" className="rounded-full border border-[var(--ui-border)] px-3 py-1 text-xs">/imakite</Link>
          <Link href="/imakite/archive" className="rounded-full border border-[var(--ui-border)] px-3 py-1 text-xs">/imakite/archive</Link>
          <button type="button" disabled={capturing} onClick={() => void captureImages()} className="rounded-full border border-[var(--ui-border)] px-3 py-1 text-xs disabled:opacity-50">{capturing ? "キャプチャ生成中..." : "キャプチャを撮る"}</button>
        </div>
      </div>
      {captureMessage && <p aria-live="polite" className="mt-3 text-sm">{captureMessage}</p>}
      <ImakiteDailyPost />
      <ImakitePlaylistPost />
    </section>
  );
}
