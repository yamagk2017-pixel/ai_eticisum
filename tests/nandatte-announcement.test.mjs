import assert from "node:assert/strict";
import test from "node:test";
import { buildNandatteUpdates, nandatteJapanDate } from "../src/lib/nandatte-announcement.ts";

const groups = () => Array.from({ length: 5 }, (_, index) => ({
  group_id: `group-${index}`, name: `グループ${index + 1}`, vote_count: 10 - index,
  last_vote_at: `2026-12-0${5 - index}T12:00:00Z`,
}));
const now = new Date("2026-12-01T15:30:00Z");

test("uses the five latest entries in source order and the publication date in Japan", () => {
  const result = buildNandatteUpdates(groups(), now);
  assert.equal(result.publicationDate, "2026-12-02");
  assert.deepEqual(result.groups.map((group) => group.group_id), groups().map((group) => group.group_id));
  assert.equal(result.text, `📕 オタクが作るリアルアイドルチャート「ナンダッテ」
12/02付の最新アップデートは…

・グループ1
・グループ2
・グループ3
・グループ4
・グループ5

なんだって！詳細は以下のページから
https://www.musicite.net/nandatte`);
  assert.equal("ranking" in result, false);
});

test("does not invent placeholders when fewer than five groups exist", () => {
  const result = buildNandatteUpdates(groups().slice(0, 2), now);
  assert.equal(result.groups.length, 2);
  assert.doesNotMatch(result.text, /\[最新アップデート|グループ3/);
  assert.equal(buildNandatteUpdates([...groups(), { ...groups()[0], group_id: "sixth" }], now).groups.length, 5);
});

test("rejects missing names, UUID fallbacks, missing dates and duplicate groups", () => {
  assert.throws(() => buildNandatteUpdates([], now), /生成できません/);
  for (const change of [{ name: " " }, { name: "group-0" }, { name: "偽の\n追記" }, { last_vote_at: null }, { last_vote_at: "broken" }]) {
    const rows = groups(); rows[0] = { ...rows[0], ...change };
    assert.throws(() => buildNandatteUpdates(rows, now), /生成できません/);
  }
  const duplicate = groups(); duplicate[1].group_id = duplicate[0].group_id;
  assert.throws(() => buildNandatteUpdates(duplicate, now), /生成できません/);
});

test("the announcement date is independent of the execution host timezone", () => {
  assert.equal(nandatteJapanDate(new Date("2026-12-31T15:00:00Z")), "2027-01-01");
});
