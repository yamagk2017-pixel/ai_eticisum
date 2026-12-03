import assert from "node:assert/strict";
import test from "node:test";
import { prepareDailyRankings } from "../scripts/prepare-daily-rankings.mjs";

const now = new Date("2026-12-01T15:30:00Z");
test("attempts both services and preserves successful NANDATTE output when IMAKITE needs research", async () => {
  const calls = [];
  const result = await prepareDailyRankings(async (kind) => {
    calls.push(kind);
    if (kind === "imakite") throw new Error("ハッシュタグ未確認");
    return { ok: true, publicationDate: "2026-12-02", text: "ナンダッテの本文" };
  }, now);
  assert.deepEqual(calls, ["imakite", "nandatte"]);
  assert.equal(result.ok, false);
  assert.equal(result.imakite.error, "ハッシュタグ未確認");
  assert.equal(result.nandatte.text, "ナンダッテの本文");
});

test("does not combine different publication days or report a partial run as success", async () => {
  const result = await prepareDailyRankings(async (kind) => ({
    ok: true, publicationDate: kind === "imakite" ? "2026-12-01" : "2026-12-02",
  }), now);
  assert.equal(result.publicationDate, "2026-12-02");
  assert.equal(result.ok, false);
  assert.equal(result.imakite.ok, false);
  assert.equal(result.nandatte.ok, true);
});
