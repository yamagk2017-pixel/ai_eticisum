import { listSetlists } from "@/lib/setlist/queries";
import { SetlistCardList } from "./setlist-card-list";
import { SetlistMain } from "./setlist-main";

export const revalidate = 60;

export default async function SetlistHomePage() {
  // Build time or DB trouble: render empty and let ISR fill it in.
  const items = await listSetlists({ limit: 60 }).catch((error) => {
    console.error("[setlist] list", error);
    return [];
  });
  return (
    <SetlistMain wide>
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[var(--ui-link)]">SETLIST</p>
        <h1 className="font-mincho-jp text-3xl font-semibold tracking-tight sm:text-4xl">セットリー</h1>
        <p className="text-sm text-[var(--ui-text-muted)]">アイドルのライブで披露された曲を、公式の投稿からまとめています。</p>
      </header>
      <SetlistCardList items={items} />
    </SetlistMain>
  );
}
