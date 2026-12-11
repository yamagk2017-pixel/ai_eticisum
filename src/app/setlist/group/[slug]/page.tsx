import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getGroupBySlug, listSetlists } from "@/lib/setlist/queries";
import { SetlistCardList } from "../../setlist-card-list";
import { SetlistMain } from "../../setlist-main";

export const revalidate = 60;

type PageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const group = await getGroupBySlug(slug).catch(() => null);
  return { title: `${group?.name_ja ?? "グループ"}のセットリスト | セットリー` };
}

export default async function SetlistGroupPage({ params }: PageProps) {
  const { slug } = await params;
  const group = await getGroupBySlug(slug);
  if (!group) notFound();
  const items = await listSetlists({ groupId: group.id, limit: 100 });
  return (
    <SetlistMain wide>
      <Link href="/setlist" className="text-xs text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)]">
        ← セットリー
      </Link>
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[var(--ui-link)]">SETLIST</p>
        <h1 className="font-mincho-jp text-3xl font-semibold tracking-tight sm:text-4xl">{group.name_ja}のセットリスト</h1>
      </header>
      <SetlistCardList items={items} showGroup={false} />
    </SetlistMain>
  );
}
