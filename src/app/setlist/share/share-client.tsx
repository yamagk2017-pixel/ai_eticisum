"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const TOKEN_KEY = "setlist-ingest-token";

type Result = { ok: boolean; message: string; url?: string | null };
type BulkRow = { url: string; result: Result | null };

const STATUS_URL_ALL = /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status(?:es)?\/\d{5,25}/gi;

/** Every distinct X post URL in pasted text (e.g. a Grok answer listing several posts). */
function extractPostUrls(value: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const match of value.match(STATUS_URL_ALL) ?? []) {
    const id = match.match(/(\d+)$/)?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    urls.push(match);
  }
  return urls;
}

async function postIngest(body: { url: string; text: string }, token: string): Promise<Result> {
  try {
    const res = await fetch("/api/setlist/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return (await res.json()) as Result;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "送信に失敗しました" };
  }
}

/**
 * Android: share target of the installed site (site.webmanifest share_target).
 * Also works on any browser: open /setlist/share?url=<post URL>.
 * The token is saved once in this browser only.
 */
export function ShareClient() {
  const params = useSearchParams();
  const initial = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" ");
  const [input, setInput] = useState(initial);
  const [token, setToken] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [result, setResult] = useState<Result | null>(null);
  const [bulk, setBulk] = useState<BulkRow[] | null>(null);
  const autoSent = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from localStorage after mount
    setToken(window.localStorage.getItem(TOKEN_KEY));
  }, []);

  const send = useCallback(async (value: string, t: string) => {
    setState("sending");
    setResult(null);
    setBulk(null);
    const urls = extractPostUrls(value);
    if (urls.length >= 2) {
      // Several posts pasted at once (e.g. a Grok answer): queue each URL in turn.
      const rows: BulkRow[] = urls.map((url) => ({ url, result: null }));
      setBulk([...rows]);
      for (let i = 0; i < rows.length; i += 1) {
        rows[i] = { url: rows[i].url, result: await postIngest({ url: rows[i].url, text: "" }, t) };
        setBulk([...rows]);
      }
    } else {
      setResult(
        await postIngest({ url: value, text: /status\/\d+/.test(value) && value.length < 200 ? "" : value }, t),
      );
    }
    setState("done");
  }, []);

  useEffect(() => {
    if (!autoSent.current && token && initial.trim()) {
      autoSent.current = true;
      void send(initial, token);
    }
  }, [token, initial, send]);

  if (!token) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-xl font-bold">セットリーに送る（初回設定）</h1>
        <p className="text-sm text-[var(--ui-text-muted)]">送信用の合言葉を入力してください。このブラウザにだけ保存されます。</p>
        <input
          type="password"
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel)] px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => {
            window.localStorage.setItem(TOKEN_KEY, tokenInput.trim());
            setToken(tokenInput.trim());
          }}
          className="self-start rounded-full bg-[var(--ui-accent)] px-5 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)]"
        >
          保存する
        </button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">セットリーに送る</h1>
      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        rows={4}
        placeholder="XのポストのURL（取得できない場合は本文も貼り付け）。Grokの回答など、URLが複数入った文章を貼るとまとめて送れます"
        className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel)] px-3 py-2 text-sm"
      />
      <button
        type="button"
        disabled={state === "sending" || !input.trim()}
        onClick={() => void send(input, token)}
        className="self-start rounded-full bg-[var(--ui-accent)] px-5 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] disabled:opacity-50"
      >
        {state === "sending" ? "処理中…" : "送信"}
      </button>
      {bulk ? (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            {bulk.length}件のURL：受付 {bulk.filter((row) => row.result?.ok).length}件
            {bulk.some((row) => row.result && !row.result.ok)
              ? `、失敗 ${bulk.filter((row) => row.result && !row.result.ok).length}件`
              : ""}
            {state === "sending" ? "（送信中…）" : ""}
          </p>
          <ul className="flex flex-col gap-1">
            {bulk.map((row) => (
              <li key={row.url} className="break-all">
                <a href={row.url} target="_blank" rel="noreferrer" className="text-[var(--ui-link)] underline">
                  {row.url.replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, "")}
                </a>
                {" … "}
                <span className={row.result && !row.result.ok ? "text-red-500" : "text-[var(--ui-text-muted)]"}>
                  {row.result ? row.result.message : "待機中"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result ? (
        <p className={`text-sm ${result.ok ? "" : "text-red-500"}`}>
          {result.message}
          {result.url ? (
            <>
              {" "}
              <a href={result.url} className="text-[var(--ui-link)] underline">
                ページを見る
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
