import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEventDate, resolveNandatteDesign, selectAnnouncementEvent } from "../scripts/lib/nandatte-card-design.mjs";

test("normalizes IMDB slash dates without accepting impossible dates", () => {
  assert.equal(normalizeEventDate("2026/12/13"), "2026-12-13");
  assert.equal(normalizeEventDate("2026/2/3"), "2026-02-03");
  for (const value of ["2026/02/30", "2026/13/01", "未定", null]) assert.equal(normalizeEventDate(value), null);
});

test("selects the next dated, sourced event and computes a Japan calendar-day countdown", () => {
  const event = (date, name = "ライブ") => ({ event_date: date, event_name: name, event_url: "https://example.com/live", venue_name: "四谷ロータス" });
  const selected = selectAnnouncementEvent([event("2026/12/26"), event("2026/12/09"), event("2026/12/13"), event("2026/12/11", "公演中止")], "2026-12-10");
  assert.equal(selected.date, "2026-12-13"); assert.equal(selected.daysUntil, 3);
  assert.equal(selectAnnouncementEvent([event("2026/12/10")], "2026-12-10").daysUntil, 0);
  assert.equal(selectAnnouncementEvent([null, event("2026/12/09"), { ...event("2026/12/11"), event_url: "javascript:alert(1)" }], "2026-12-10"), null);
});

test("keeps the adopted Neon Pop layout while changing the daily palette", () => {
  const group = "novel-junction";
  const first = resolveNandatteDesign("2026-12-10", group);
  assert.deepEqual(resolveNandatteDesign("2026-12-10", group), first);
  assert.equal(first.layout, "collage");
  const next = resolveNandatteDesign("2026-12-11", group);
  assert.equal(next.layout, "collage");
  assert.notEqual(next.accentVariant, first.accentVariant);
  for (const date of ["2026-12-15", "2026-12-26", "2027-01-01"]) {
    assert.equal(resolveNandatteDesign(date, group).layout, "collage");
  }
});

test("applies Christmas and year-end themes only during their scheduled windows", () => {
  for (const [date, theme] of [["2026-12-14", "neon"], ["2026-12-15", "christmas"], ["2026-12-25", "christmas"], ["2026-12-26", "yearend"], ["2027-01-01", "neon"]]) {
    assert.equal(resolveNandatteDesign(date, "group").theme, theme);
  }
  assert.equal(resolveNandatteDesign("2026-12-10", "group", { theme: "christmas", layout: "wide" }).theme, "christmas");
  assert.throws(() => resolveNandatteDesign("2026-02-30", "group"));
  assert.throws(() => resolveNandatteDesign("2026-12-10", "group", { theme: "unknown" }));
});
