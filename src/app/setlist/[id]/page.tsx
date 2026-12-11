import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SafeTweetEmbed } from "@/app/buzzttara/safe-tweet-embed";
import { formatEventDate, getSetlist, type SetlistSong } from "@/lib/setlist/queries";

export const revalidate = 60;

type PageProps = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(id: string) {
  if (!UUID.test(id)) return null;
  return getSetlist(id);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const item = await load(id).catch(() => null);
  if (!item) return { title: "セットリー" };
  const parts = [item.group?.name_ja, item.event_name, formatEventDate(item.event_date)].filter(Boolean);
  return {
    title: `${parts.join(" ")} セットリスト | セットリー`,
    description: item.songs
      .filter((s) => s.kind === "song")
      .map((s) => s.title)
      .slice(0, 10)
      .join(" / "),
  };
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2 text-sm">
      <dt className="w-20 shrink-0 text-[var(--ui-text-subtle)]">{label}</dt>
      <dd className="min-w-0 flex-1">{value || <span className="text-[var(--ui-text-subtle)]">—</span>}</dd>
    </div>
  );
}

function SongLine({ song, number }: { song: SetlistSong; number: number | null }) {
  const label = song.kind === "se" ? "SE" : song.kind === "mc" ? "MC" : number !== null ? String(number).padStart(2, "0") : "";
  return (
    <li className="flex items-baseline gap-3 py-2">
      <span className="w-8 shrink-0 text-right font-mono text-xs text-[var(--ui-text-subtle)]">{label}</span>
      {song.spotify_track_id ? (
        <a
          href={`https://open.spotify.com/track/${song.spotify_track_id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--ui-link)] underline-offset-4 hover:underline"
        >
          {song.title}
        </a>
      ) : (
        <span className={song.kind === "song" ? "" : "text-[var(--ui-text-muted)]"}>{song.title}</span>
      )}
    </li>
  );
}

export default async function SetlistDetailPage({ params }: PageProps) {
  const { id } = await params;
  const item = await load(id);
  if (!item) notFound();

  let count = 0;
  const numbered = item.songs.map((song) => ({ song, number: song.kind === "song" ? ++count : null }));
  const main = numbered.filter((s) => !s.song.is_encore);
  const encore = numbered.filter((s) => s.song.is_encore);

  return (
    <>
      <Link href="/setlist" className="text-xs text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)]">
        ← セットリー
      </Link>

      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[var(--ui-link)]">SETLIST</p>
        {item.group?.slug ? (
          <Link href={`/setlist/group/${item.group.slug}`} className="text-2xl font-bold hover:underline">
            {item.group.name_ja}
          </Link>
        ) : (
          <h1 className="text-2xl font-bold">{item.group?.name_ja}</h1>
        )}
        {item.event_name ? <p className="text-base text-[var(--ui-text-muted)]">{item.event_name}</p> : null}
      </header>

      <dl className="divide-y divide-[var(--ui-border)] rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-panel)] px-5">
        <Row label="イベント" value={item.event_name} />
        <Row label="開催日時" value={formatEventDate(item.event_date, item.start_time)} />
        <Row label="会場" value={item.venue_name} />
        <Row label="グループ" value={item.group?.name_ja} />
        <Row
          label="共演者"
          value={
            item.costars.length > 0 ? (
              <span className="flex flex-wrap gap-x-3 gap-y-1">
                {item.costars.map((c) =>
                  c.group?.slug ? (
                    <Link key={c.position} href={`/setlist/group/${c.group.slug}`} className="text-[var(--ui-link)] hover:underline">
                      {c.name}
                    </Link>
                  ) : (
                    <span key={c.position}>{c.name}</span>
                  ),
                )}
              </span>
            ) : null
          }
        />
      </dl>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">セットリスト</h2>
        <ol className="divide-y divide-[var(--ui-border)] rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-panel)] px-4">
          {main.map(({ song, number }) => (
            <SongLine key={song.position} song={song} number={number} />
          ))}
          {encore.length > 0 ? (
            <li className="py-2 text-xs font-semibold tracking-widest text-[var(--ui-text-subtle)]">ENCORE</li>
          ) : null}
          {encore.map(({ song, number }) => (
            <SongLine key={song.position} song={song} number={number} />
          ))}
        </ol>
        <p className="text-xs text-[var(--ui-text-subtle)]">リンクのある曲はSpotifyで聴けます。</p>
      </section>

      {item.source_url ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-[var(--ui-text-muted)]">出典</h2>
          <SafeTweetEmbed tweetId={item.source_tweet_id} tweetUrl={item.source_url} />
        </section>
      ) : null}
    </>
  );
}
