/** Fail rather than export the wrong group or a partial/invalid vote snapshot. */
export function validateNandatteChart(first, payload) {
  const { group, metricCounts, totalVotes } = payload;
  if (!first?.slug || group?.id !== first.group_id || group?.slug !== first.slug ||
    group?.name_ja?.trim() !== first.name?.trim()) {
    throw new Error("最新アップデート1組目と投票結果のグループが一致しません。");
  }
  if (!Number.isSafeInteger(totalVotes) || totalVotes <= 0 || totalVotes !== Number(first.vote_count)) {
    throw new Error("投票数が変わったか取得に失敗しました。再実行してください。");
  }
  if (!Array.isArray(metricCounts) || !metricCounts.length || metricCounts.some((row) =>
    !row.label?.trim() || !Number.isSafeInteger(row.count) || row.count < 0 || row.count > totalVotes)) {
    throw new Error("投票結果の全項目を確認できません。");
  }
  return { group, totalVotes, metricCounts };
}
