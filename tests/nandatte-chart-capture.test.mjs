import assert from "node:assert/strict";
import test from "node:test";
import { validateNandatteChart } from "../scripts/lib/nandatte-chart-data.mjs";
import { sortNandatteCounts } from "../src/lib/nandatte-chart-capture.ts";

const first = { group_id: "latest-group", slug: "latest-group", name: "最新のグループ", vote_count: 8 };
const payload = () => ({
  group: { id: first.group_id, slug: first.slug, name_ja: first.name }, totalVotes: 8,
  metricCounts: Array.from({ length: 10 }, (_, i) => ({ label: `項目${i + 1}`, count: 8 - Math.floor(i / 2) })),
});

test("keeps every voting metric for the first latest-update group, including sixth and later", () => {
  const result = validateNandatteChart(first, payload());
  assert.equal(result.group.id, first.group_id);
  assert.equal(result.metricCounts.length, 10);
  assert.equal(result.metricCounts[9].label, "項目10");
});

test("rejects another group's chart even when its name matches", () => {
  for (const field of ["id", "slug", "name_ja"]) {
    const wrong = payload(); wrong.group[field] = "別のグループ";
    assert.throws(() => validateNandatteChart(first, wrong), /一致しません/);
  }
  assert.throws(() => validateNandatteChart({ ...first, slug: null }, payload()), /一致しません/);
});

test("rejects failed or changed vote counts and missing chart data", () => {
  for (const totalVotes of [0, 7, 9, null]) {
    assert.throws(() => validateNandatteChart(first, { ...payload(), totalVotes }), /再実行/);
  }
  for (const metricCounts of [[], null, [{ label: "", count: 1 }], [{ label: "a", count: -1 }],
    [{ label: "a", count: 9 }], [{ label: "a", count: 1.2 }]]) {
    assert.throws(() => validateNandatteChart(first, { ...payload(), metricCounts }), /全項目/);
  }
});

test("orders chart rows like the detail page without altering the API snapshot", () => {
  const original = [{ label: "衣装", count: 1 }, { label: "有松祐梨（かわいい）", count: 7 }, { label: "楽曲", count: 7 }];
  assert.deepEqual(sortNandatteCounts(original).map((row) => row.label), ["楽曲", "有松祐梨（かわいい）", "衣装"]);
  assert.equal(original[0].label, "衣装");
});
