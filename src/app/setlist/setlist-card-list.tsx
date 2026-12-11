import Link from "next/link";
import { formatEventDate, type SetlistSummary } from "@/lib/setlist/queries";

/** Card grid in the same style as the news archive (/news): image on top, info below, 1/2/3 columns. */
export function SetlistCardList({ items, showGroup = true }: { items: SetlistSummary[]; showGroup?: boolean }) {
  if (items.length === 0) {
    return <p className="text-sm text-[var(--ui-text-subtle)]">まだセットリストがありません。</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => (
        <SetlistCard key={item.id} item={item} showGroup={showGroup} />
      ))}
    </div>
  );
}

function SetlistCard({ item, showGroup }: { item: SetlistSummary; showGroup: boolean }) {
  const href = `/setlist/${item.id}`;
  const groupName = item.group?.name_ja ?? null;
  const image = item.group?.artist_image_url ?? null;
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel)]">
      <Link href={href} className="block h-60 shrink-0 overflow-hidden">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={groupName ?? ""} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full items-center justify-center bg-[var(--ui-panel-soft)] text-xs text-[var(--ui-text-subtle)]">
            No Image
          </div>
        )}
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ui-text-subtle)]">
          <span>{formatEventDate(item.event_date) ?? "開催日未確定"}</span>
          {item.venue_name ? <span className="min-w-0 truncate">{item.venue_name}</span> : null}
        </div>

        {showGroup && groupName ? (
          item.group?.slug ? (
            <Link
              href={`/setlist/group/${item.group.slug}`}
              className="text-sm font-semibold text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"
            >
              {groupName}
            </Link>
          ) : (
            <p className="text-sm font-semibold text-[var(--ui-text-muted)]">{groupName}</p>
          )
        ) : null}

        <Link href={href} className="block">
          <h2 className="line-clamp-3 font-mincho-jp text-lg font-semibold leading-snug text-[var(--ui-text)] underline decoration-zinc-400 underline-offset-4 dark:decoration-zinc-500">
            {item.event_name ?? "イベント名未確定"}
          </h2>
        </Link>

        <p className="mt-auto pt-1 text-xs text-[var(--ui-text-subtle)]">{item.song_count}曲</p>
      </div>
    </article>
  );
}
