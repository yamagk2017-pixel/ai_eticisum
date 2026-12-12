import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RelatedGroupsSidebar } from "@/components/news/related-groups-sidebar";
import { getNewsRelatedGroupsInfo } from "@/lib/news/related-groups";
import { formatEventDate, getSetlist, type SetlistSection, type SetlistSong } from "@/lib/setlist/queries";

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

function SongList({ songs }: { songs: SetlistSong[] }) {
  let count = 0;
  const numbered = songs.map((song) => ({ song, number: song.kind === "song" ? ++count : null }));
  const main = numbered.filter((s) => !s.song.is_encore);
  const encore = numbered.filter((s) => s.song.is_encore);
  return (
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
  );
}

function sectionTitle(section: SetlistSection, index: number) {
  return section.label?.trim() || `${index + 1}回目のライブ`;
}

export default async function SetlistDetailPage({ params }: PageProps) {
  const { id } = await params;
  const item = await load(id);
  if (!item) notFound();

  // Several stages of the group at one event: one list per stage, numbered from 01 each time.
  const sections = item.sections
    ? item.sections
        .map((section, index) => ({ section, index, songs: item.songs.filter((s) => s.section === index) }))
        .filter((s) => s.songs.length > 0)
    : null;
  const sectionVenues = item.sections
    ? [...new Set(item.sections.map((s) => s.venue_name?.trim()).filter((v): v is string => Boolean(v)))]
    : [];
  const venueText = item.venue_name ?? (sectionVenues.length > 0 ? sectionVenues.join(" / ") : null);

  const group = item.group;
  const groupPanels = group
    ? await getNewsRelatedGroupsInfo([{ imdGroupId: group.id, groupNameJa: group.name_ja ?? "" }]).catch(() => [])
    : [];
  const groupHref = group?.slug ? `/setlist/group/${group.slug}` : null;
  const imageUrl = group?.artist_image_url?.trim() || null;
  const dateText = formatEventDate(item.event_date, item.start_time);
  const performers = [
    ...(group?.name_ja ? [{ key: "self", name: group.name_ja, href: groupHref }] : []),
    ...item.costars
      .filter((c) => !group || c.group_id !== group.id)
      .map((c) => ({
        key: `costar-${c.position}`,
        name: c.name,
        href: c.group?.slug ? `/setlist/group/${c.group.slug}` : null,
      })),
  ];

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
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 lg:gap-x-6">
          <div className="col-start-1 row-start-1 min-w-0 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[var(--ui-link)]">SETLIST</p>
            {group?.name_ja ? (
              <p className="text-lg font-semibold leading-snug text-[var(--ui-text-muted)] sm:text-xl">
                {groupHref ? (
                  <Link href={groupHref} className="hover:underline">
                    {group.name_ja}
                  </Link>
                ) : (
                  group.name_ja
                )}
              </p>
            ) : null}
            <h1 className="font-mincho-jp text-2xl font-semibold leading-tight sm:text-3xl">
              {item.event_name ?? "セットリスト"}
            </h1>
          </div>
          {imageUrl ? (
            <Image
              src={imageUrl}
              alt={group?.name_ja ? `${group.name_ja}の画像` : ""}
              width={185}
              height={185}
              className="col-start-2 row-start-1 h-[88px] w-[88px] rounded-xl object-cover sm:row-span-2 sm:h-[110px] sm:w-[110px] lg:h-[185px] lg:w-[185px]"
              unoptimized
            />
          ) : null}
          {dateText || venueText || performers.length > 0 ? (
            <div className="col-span-2 row-start-2 space-y-1 pt-3 text-sm sm:col-span-1 sm:col-start-1">
              {dateText ? <p>{dateText}</p> : null}
              {venueText ? <p className="break-words">{venueText}</p> : null}
              {performers.length > 0 ? (
                <div className="pt-2">
                  <p className="text-xs font-semibold text-[var(--ui-text-subtle)]">出演者</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    {performers.map((p) =>
                      p.href ? (
                        <Link key={p.key} href={p.href} className="text-[var(--ui-link)] hover:underline">
                          {p.name}
                        </Link>
                      ) : (
                        <span key={p.key}>{p.name}</span>
                      ),
                    )}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="nandatte-profile-divider mt-4 h-px w-full bg-zinc-300" />
      </header>

      <div className={groupPanels.length > 0 ? "lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8" : ""}>
        <article className="flex min-w-0 flex-col gap-10">
          <section className="flex flex-col gap-3">
            <h2 className="font-mincho-jp text-xl font-medium leading-tight sm:text-2xl">セットリスト</h2>
            {sections ? (
              <div className="flex flex-col gap-8">
                {sections.map(({ section, index, songs }) => {
                  const meta = [section.start_time ? `${section.start_time}〜` : null, section.venue_name]
                    .filter(Boolean)
                    .join("　");
                  return (
                    <div key={index} className="flex flex-col gap-1">
                      <h3 className="border-l-4 border-[var(--ui-link)] pl-3 text-base font-semibold leading-snug sm:text-lg">
                        {sectionTitle(section, index)}
                      </h3>
                      {meta ? <p className="pl-4 text-sm text-[var(--ui-text-muted)]">{meta}</p> : null}
                      <SongList songs={songs} />
                    </div>
                  );
                })}
              </div>
            ) : (
              <SongList songs={item.songs} />
            )}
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

          <p className="text-xs leading-relaxed text-[var(--ui-text-subtle)]">
            このセットリストは、公式やメンバーなどのSNS投稿をもとに作成しています。曲名の表記や曲順が実際と異なる場合や、抜け漏れがある場合があります。正確な内容は出典の投稿をご確認ください。
          </p>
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
