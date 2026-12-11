import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RelatedGroupsSidebar } from "@/components/news/related-groups-sidebar";
import { getNewsRelatedGroupsInfo } from "@/lib/news/related-groups";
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
    <>
      <dt className="font-semibold text-[var(--ui-text-subtle)]">{label}</dt>
      <dd className="min-w-0 break-words">{value || <span className="text-[var(--ui-text-subtle)]">—</span>}</dd>
    </>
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

  const group = item.group;
  const groupPanels = group
    ? await getNewsRelatedGroupsInfo([{ imdGroupId: group.id, groupNameJa: group.name_ja ?? "" }]).catch(() => [])
    : [];
  const groupHref = group?.slug ? `/setlist/group/${group.slug}` : null;
  const imageUrl = group?.artist_image_url?.trim() || null;

  return (
    <main className="mx-auto w-full max-w-6xl px-6 pb-16 pt-10 sm:px-12">
      <nav aria-label="Breadcrumb" className="mb-8 flex flex-wrap items-center gap-2 text-xs text-[var(--ui-text-subtle)]">
        <Link href="/" className="underline underline-offset-2">
          Home
        </Link>
        <span>&gt;</span>
        <Link href="/setlist" className="underline underline-offset-2">
          セットリー
        </Link>
        {group?.name_ja ? (
          <>
            <span>&gt;</span>
            {groupHref ? (
              <Link href={groupHref} className="underline underline-offset-2">
                {group.name_ja}
              </Link>
            ) : (
              <span>{group.name_ja}</span>
            )}
          </>
        ) : null}
        {item.event_name ? (
          <>
            <span>&gt;</span>
            <span className="max-w-full truncate text-[var(--ui-text)]">{item.event_name}</span>
          </>
        ) : null}
      </nav>

      <header className="mb-8">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 lg:gap-6">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--ui-text-subtle)]">
              <span className="font-semibold uppercase tracking-[0.3em] text-[var(--ui-link)]">SETLIST</span>
              {formatEventDate(item.event_date) ? <span>{formatEventDate(item.event_date)}</span> : null}
              {item.venue_name ? <span>{item.venue_name}</span> : null}
            </div>
            <h1 className="font-mincho-jp text-3xl font-normal leading-tight tracking-tight sm:text-5xl lg:text-6xl">
              {groupHref ? (
                <Link href={groupHref} className="hover:underline">
                  {group?.name_ja}
                </Link>
              ) : (
                group?.name_ja
              )}
            </h1>
            {item.event_name ? (
              <p className="font-mincho-jp text-lg leading-snug text-[var(--ui-text-muted)] sm:text-xl">{item.event_name}</p>
            ) : null}
          </div>
          {imageUrl ? (
            <Image
              src={imageUrl}
              alt={group?.name_ja ? `${group.name_ja}の画像` : ""}
              width={185}
              height={185}
              className="h-[88px] w-[88px] rounded-xl object-cover sm:h-[110px] sm:w-[110px] lg:h-[185px] lg:w-[185px]"
              unoptimized
            />
          ) : null}
        </div>
        <div className="nandatte-profile-divider mt-4 h-px w-full bg-zinc-300" />
      </header>

      <div className={groupPanels.length > 0 ? "lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8" : ""}>
        <article className="flex min-w-0 flex-col gap-10">
          <dl className="grid gap-x-4 gap-y-3 text-sm grid-cols-[88px_minmax(0,1fr)] sm:grid-cols-[150px_minmax(0,1fr)]">
            <Row label="イベント" value={item.event_name} />
            <Row label="開催日時" value={formatEventDate(item.event_date, item.start_time)} />
            <Row label="会場" value={item.venue_name} />
            <Row label="グループ" value={group?.name_ja} />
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

          <section className="flex flex-col gap-3">
            <h2 className="font-mincho-jp text-xl font-medium leading-tight sm:text-2xl">セットリスト</h2>
            <ol className="divide-y divide-[var(--ui-border)]">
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
            <section className="flex flex-col gap-3">
              <h2 className="font-mincho-jp text-xl font-medium leading-tight sm:text-2xl">出典</h2>
              <a
                href={item.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-sm text-[var(--ui-link)] underline-offset-4 hover:underline"
              >
                {item.source_url}
              </a>
            </section>
          ) : null}
        </article>

        {groupPanels.length > 0 ? (
          <div className="mt-12 min-w-0 lg:mt-0">
            <RelatedGroupsSidebar groups={groupPanels} />
          </div>
        ) : null}
      </div>
    </main>
  );
}
