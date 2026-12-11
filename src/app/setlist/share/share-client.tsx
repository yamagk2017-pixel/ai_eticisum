"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const TOKEN_KEY = "setlist-ingest-token";

type Result = { ok: boolean; message: string; url?: string | null };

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
  const autoSent = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from localStorage after mount
    setToken(window.localStorage.getItem(TOKEN_KEY));
  }, []);

  const send = useCallback(
    async (value: string, t: string) => {
      setState("sending");
      setResult(null);
      try {
        const res = await fetch("/api/setlist/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ url: value, text: /status\/\d+/.test(value) && value.length < 200 ? "" : value }),
        });
        const json = (await res.json()) as Result;
        setResult(json);
      } catch (error) {
        setResult({ ok: false, message: error instanceof Error ? error.message : "送信に失敗しました" });
      } finally {
        setState("done");
      }
    },
    [],
  );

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
        placeholder="XのポストのURL（取得できない場合は本文も貼り付け）"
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
