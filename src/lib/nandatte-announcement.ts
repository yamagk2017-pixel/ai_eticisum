export type NandatteUpdateItem = {
  group_id: string;
  name?: string | null;
  slug?: string | null;
  imageUrl?: string | null;
  vote_count?: number | string;
  last_vote_at?: string | null;
};

export function nandatteJapanDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
}

export function buildNandatteUpdates(items: NandatteUpdateItem[], now = new Date()) {
  const groups = items.slice(0, 5);
  if (!groups.length || new Set(groups.map((item) => item.group_id)).size !== groups.length ||
    groups.some((item) => !item.group_id || !item.name?.trim() || item.name.trim() === item.group_id ||
      /[\r\n]/u.test(item.name) || !item.last_vote_at || !Number.isFinite(Date.parse(item.last_vote_at)))) {
    throw new Error("最新アップデートのグループ名・更新日時を確認できないため、告知文を生成できません。");
  }
  const publicationDate = nandatteJapanDate(now);
  const dateLabel = `${publicationDate.slice(5, 7)}/${publicationDate.slice(8, 10)}`;
  const lines = groups.map((item) => `・${item.name!.trim()}`).join("\n");
  const text = `📕 オタクが作るリアルアイドルチャート「ナンダッテ」\n${dateLabel}付の最新アップデートは…\n\n${lines}\n\nなんだって！詳細は以下のページから\nhttps://www.musicite.net/nandatte`;
  return { publicationDate, generatedAt: now.toISOString(), groups, text };
}
