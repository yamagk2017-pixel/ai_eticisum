const DAY = 86400000;

export function normalizeEventDate(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return null;
  const date = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

export function selectAnnouncementEvent(events, publicationDate) {
  return events.flatMap((row) => {
    const date = normalizeEventDate(row?.event_date);
    const name = row?.event_name?.trim();
    let sourceUrl;
    try { sourceUrl = new URL(row?.event_url); } catch { return []; }
    if (!date || date < publicationDate || !name || /中止|延期|キャンセル|未定|[\r\n]/u.test(name) ||
      sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password) return [];
    return [{ date, name, venue: row.venue_name?.trim() || null, sourceUrl: sourceUrl.href,
      daysUntil: Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${publicationDate}T00:00:00Z`)) / DAY) }];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, "ja"))[0] ?? null;
}

export function resolveNandatteDesign(publicationDate, groupId, overrides = {}) {
  if (normalizeEventDate(publicationDate) !== publicationDate) throw new Error("デザインの日付が不正です。");
  const month = Number(publicationDate.slice(5, 7));
  const day = Number(publicationDate.slice(8));
  const season = month === 12 || month <= 2 ? "winter" : month <= 5 ? "spring" : month <= 8 ? "summer" : "autumn";
  const automaticTheme = month === 12 && day >= 15 && day <= 25 ? "christmas" : month === 12 && day >= 26 ? "yearend" : "neon";
  const theme = overrides.theme ?? automaticTheme;
  const groupSeed = [...groupId].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const daySeed = Math.floor(Date.parse(`${publicationDate}T00:00:00Z`) / DAY);
  // Adopt the Neon Pop arrangement: photo on the left, voting results on the right.
  const layout = overrides.layout ?? "collage";
  if (!["neon", "christmas", "yearend"].includes(theme) || !["collage", "reverse", "wide"].includes(layout)) {
    throw new Error("告知デザインの指定が不正です。");
  }
  return { theme, layout, season, accentVariant: (daySeed + groupSeed) % 4,
    label: theme === "christmas" ? "CHRISTMAS SPARKLE" : theme === "yearend" ? "YEAR-END FEVER" : "DAILY OSHI DISCOVERY",
    headline: theme === "christmas" ? "推しに、ときめく。" : theme === "yearend" ? "好きで、締めくくれ。" : "この魅力、見つけた！" };
}
