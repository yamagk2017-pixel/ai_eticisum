"use client";

import { useEffect, useRef, useState } from "react";
import { extractTweetId } from "@/lib/buzzttara/tweet-url";
import { useThemeMode } from "@/lib/theme/use-theme-mode";

type WidgetTheme = "light" | "dark";
type Widgets = {
  createTweet(
    id: string,
    target: HTMLElement,
    options: { theme: WidgetTheme; lang: "ja"; dnt: true; align: "center" }
  ): Promise<HTMLElement | undefined>;
};

function getWidgets() {
  return (window as Window & { twttr?: { widgets?: Widgets } }).twttr?.widgets;
}

let widgetsPromise: Promise<Widgets> | undefined;

function loadWidgets(): Promise<Widgets> {
  const widgets = getWidgets();
  if (widgets?.createTweet) return Promise.resolve(widgets);
  if (widgetsPromise) return widgetsPromise;

  widgetsPromise = new Promise<Widgets>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("X widgets unavailable"));
    };
    const timer = window.setTimeout(fail, 12000);
    script.src = "https://platform.twitter.com/widgets.js";
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timer);
      const loaded = getWidgets();
      if (loaded?.createTweet) resolve(loaded);
      else fail();
    };
    document.head.appendChild(script);
  }).catch((error) => {
    widgetsPromise = undefined;
    throw error;
  });
  return widgetsPromise;
}

type SafeTweetEmbedProps = {
  tweetUrl: string;
  compact?: boolean;
};

export function SafeTweetEmbed({ tweetUrl, compact }: SafeTweetEmbedProps) {
  const theme = useThemeMode() === "dark" ? "dark" : "light";
  const id = extractTweetId(tweetUrl);
  return <TweetCard key={`${id}-${theme}`} id={id} theme={theme} tweetUrl={tweetUrl} compact={compact} />;
}

function TweetCard({ id, theme, tweetUrl, compact }: SafeTweetEmbedProps & {
  id: string | null;
  theme: WidgetTheme;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"loading" | "ready" | "fallback">(id ? "loading" : "fallback");

  useEffect(() => {
    const container = host.current;
    if (!container || !id) return;

    // Isolate late widget callbacks from a new render after a theme or route change.
    const target = document.createElement("div");
    container.appendChild(target);
    let timer: number | undefined;
    const fail = () => {
      if (!target.parentNode) return;
      target.remove();
      setMode("fallback");
    };
    const render = async () => {
      try {
        const widgets = await loadWidgets();
        if (!target.parentNode) return;
        timer = window.setTimeout(fail, 15000);
        const widget = await widgets.createTweet(id, target, { theme, lang: "ja", dnt: true, align: "center" });
        if (!target.parentNode) return;
        if (widget) setMode("ready");
        else fail();
      } catch {
        fail();
      } finally {
        clearTimeout(timer);
      }
    };

    let observer: IntersectionObserver | undefined;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer?.disconnect();
        void render();
      }, { rootMargin: "400px 0px" });
      observer.observe(container);
    } else {
      void render();
    }
    return () => {
      observer?.disconnect();
      clearTimeout(timer);
      target.remove();
    };
  }, [id, theme]);

  return (
    <div className="relative my-3 [&_.twitter-tweet]:min-w-0! [&_iframe]:max-w-full!">
      <div ref={host} className={mode === "loading" ? "invisible min-h-[420px]" : ""} />
      {mode !== "ready" && (
        <div className={`rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel)] p-4 text-center text-[var(--ui-text-muted)] ${
          compact ? "text-xs" : "text-sm"
        } ${mode === "loading" ? "absolute inset-0 flex flex-col items-center justify-center" : ""}`}>
          <p>{mode === "loading" ? "投稿を読み込み中…" : "埋め込みを表示できないため、Xでご確認ください。"}</p>
          <a
            href={id ? tweetUrl : "https://x.com/"}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex rounded-full border border-zinc-400 px-3 py-1 text-[var(--ui-link)] hover:text-[var(--ui-link-hover)]"
          >
            Xで開く →
          </a>
        </div>
      )}
    </div>
  );
}
