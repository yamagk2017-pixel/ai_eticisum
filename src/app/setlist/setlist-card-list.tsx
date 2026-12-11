import Link from "next/link";
import { formatEventDate, type SetlistSummary } from "@/lib/setlist/queries";

export function SetlistCardList({ items, showGroup = true }: { items: SetlistSummary[]; showGroup?: boolean }) {
  if (items.length === 0) {
    return <p className="text-sm text-[var(--ui-text-subtle)]">まだセットリストがありません。</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-[var(--ui-border)] rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-panel)]">
      {items.map((item) => (
        <li key={item.id}>
          <Link href={`/setlist/${item.id}`} className="flex flex-col gap-1 px-5 py-4 transition hover:bg-[var(--ui-panel-soft)]">
            <span className="text-xs text-[var(--ui-text-subtle)]">
              {formatEventDate(item.event_date) ?? "開催日未確定"}
              {item.venue_name ? ` ・ ${item.venue_name}` : ""}
            </span>
            {showGroup && item.group?.name_ja ? (
              <span className="text-base font-semibold">{item.group.name_ja}</span>
            ) : null}
            <span className="text-sm text-[var(--ui-text-muted)]">
              {item.event_name ?? "イベント名未確定"}
              <span className="ml-2 text-xs text-[var(--ui-text-subtle)]">{item.song_count}曲</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
