import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { NandatteChart } from "../../src/components/nandatte-chart";
import { captureNandatteChart, sortNandatteCounts } from "../../src/lib/nandatte-chart-capture";

type AnnouncementCard = {
  displayName: string;
  metricCounts: { label: string; count: number }[];
  artistImage: string;
  publicationDate: string;
  totalVotes: number;
  design: { theme: string; layout: string; season: string; accentVariant: number; label: string; headline: string };
  event: { date: string; name: string; venue: string | null; sourceUrl: string; daysUntil: number } | null;
};

export async function renderAndCapture({ displayName, metricCounts, artistImage, publicationDate, totalVotes, design, event }: AnnouncementCard) {
  const host = document.getElementById("chart-root");
  if (!host) throw new Error("チャートの描画先がありません。");
  const counts = sortNandatteCounts(metricCounts);
  const root = createRoot(host);
  flushSync(() => root.render(
    <article className={`nandatte-announcement theme-${design.theme} layout-${design.layout} season-${design.season} accent-${design.accentVariant}`}>
      <div className="announcement-decor" aria-hidden="true">
        <span className="decor-star star-one">✦</span><span className="decor-star star-two">✳</span><span className="decor-star star-three">✦</span>
        <span className="decor-orbit" /><span className="decor-snow snow-one">❄</span><span className="decor-snow snow-two">❄</span>
        {Array.from({ length: 18 }, (_, index) => <i key={index} className="decor-confetti" style={{ left: `${(index * 37) % 100}%`, top: `${(index * 19) % 98}%`, transform: `rotate(${index * 43}deg)` }} />)}
      </div>
      <header className="announcement-header">
        <div><p className="announcement-eyebrow">オタクが作る、リアルアイドルチャート。</p><h1>ナンダッテ</h1></div>
        <div className="announcement-date"><span>LATEST UPDATE</span><strong>{publicationDate.slice(5).replace("-", ".")}</strong><span>{publicationDate.slice(0, 4)}</span></div>
      </header>
      <div className="announcement-shout"><span>{design.label}</span><strong>{design.headline}</strong><b>LOVE!</b></div>
      <div className="announcement-content">
        <section className="announcement-artist">
          {/* This local PNG export uses an embedded source image, not Next's image server. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img data-artist-image="true" src={artistImage} alt={displayName} />
          <div className="announcement-photo-shade" />
          <span className="announcement-photo-tag">本日の注目グループ！</span>
          <div className="announcement-artist-caption"><p>知れば、もっと好きになる。</p><h2>{displayName}</h2><span>ってこんなグループなんだって！</span></div>
        </section>
        <section className="announcement-results">
          <div className="announcement-results-heading"><p className="announcement-eyebrow">FANS&apos; VOICE / オタクの声を可視化！</p><h2>ここが好き！<span>↗</span></h2><p>みんなが選んだ推しポイント</p></div>
          <NandatteChart variant="announcement" displayName={displayName} counts={counts} maxCount={counts[0]?.count ?? 0} />
          <div className="announcement-votes"><span>投票総数 <strong>{totalVotes}</strong> 票</span><span>複数項目への投票を含みます</span></div>
        </section>
      </div>
      {event && <section className="announcement-event" data-announcement-event="true">
        <div className="announcement-event-date"><span>NEXT LIVE</span><strong>{Number(event.date.slice(5, 7))}.{event.date.slice(8)}</strong><b>{event.daysUntil === 0 ? "本日開催" : `開催まであと${event.daysUntil}日`}</b></div>
        <div className="announcement-event-info"><p>次はライブで会おう！</p><h2>{event.name}</h2><span>{event.venue ? `＠ ${event.venue}` : "詳細は公演ページへ"}</span></div>
        <span className="announcement-event-arrow">↗</span>
      </section>}
      <footer className="announcement-footer"><div><strong>あなたの「好き」が、魅力を伝える。</strong><p>グループの詳細・投票はナンダッテで</p></div><div className="announcement-site">musicite.net/nandatte <span>↗</span></div></footer>
    </article>
  ));
  const chart = host.firstElementChild as HTMLElement;
  if (chart.querySelectorAll("[data-nandatte-metric]").length !== counts.length) {
    throw new Error("投票結果の全項目を描画できませんでした。");
  }
  const photo = chart.querySelector<HTMLImageElement>("[data-artist-image]");
  if (!photo) throw new Error("アーティスト画像がありません。");
  await photo.decode();
  if (!photo.naturalWidth) throw new Error("アーティスト画像を表示できません。");
  await document.fonts.ready;
  // Fail rather than export a clipped long name or voting label.
  if ([...chart.querySelectorAll<HTMLElement>("h2, .announcement-metric-label > span:first-child")]
    .some((node) => node.scrollWidth > node.clientWidth + 1)) throw new Error("画像内の文字が表示幅を超えています。");
  return { dataUrl: await captureNandatteChart(chart), metricCount: counts.length };
}
