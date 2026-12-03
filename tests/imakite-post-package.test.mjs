import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { saveImakiteCaptureImages, writeImakitePostPackage, verifyImakitePostPackage } from "../scripts/lib/imakite-post-package.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=", "base64");
const announcement = { status: "ready", issues: [], publicationDate: "2026-12-02", snapshotDate: "2026-12-01", groupId: "group", groupName: "会心ノ一撃", post1: "生成した1件目", post2: "生成した2件目" };
async function fixture(t) {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "imakite-package-test-"));
  t.after(() => fs.rm(outDir, { recursive: true, force: true }));
  const files = ["imakite-top1.png", "imakite-top12.png"].map((name) => path.join(outDir, name));
  await Promise.all(files.map((file) => fs.writeFile(file, png)));
  return { outDir, announcement, capture: { files, url: "https://www.musicite.net/imakite" } };
}

test("pairs the two existing capture filenames with the right posts and preserves edited text", async (t) => {
  const input = await fixture(t);
  const result = await writeImakitePostPackage({ ...input, drafts: { post1: "手動編集済み1件目", post2: "手動編集済み2件目" } });
  const manifest = await verifyImakitePostPackage(result.manifestPath, "2026-12-02");
  assert.equal(manifest.posts.length, 2);
  assert.equal(manifest.posts[0].text, "手動編集済み1件目");
  assert.equal(manifest.posts[0].image.path, input.capture.files[0]);
  assert.equal(manifest.posts[0].replyTo, null);
  assert.equal(manifest.posts[1].image.path, input.capture.files[1]);
  assert.equal(manifest.posts[1].replyTo, "post1");
  assert.equal(await fs.readFile(manifest.posts[0].textFile, "utf8"), "手動編集済み1件目\n");
});

test("cannot publish a ready manifest for missing images or incomplete research", async (t) => {
  const input = await fixture(t);
  await assert.rejects(writeImakitePostPackage({ ...input, capture: { ...input.capture, files: input.capture.files.slice(0, 1) } }), /今回のキャプチャ/);
  await assert.rejects(fs.access(path.join(input.outDir, "manifest.json")));
  await assert.rejects(writeImakitePostPackage({ ...input, announcement: { ...announcement, status: "needs_review", issues: ["イベント未確認"] } }), /イベント未確認/);
  await assert.rejects(fs.access(path.join(input.outDir, "manifest.json")));
});

test("rejects yesterday's package and changed images or text before attachment", async (t) => {
  const input = await fixture(t);
  const { manifestPath, manifest } = await writeImakitePostPackage(input);
  await assert.rejects(verifyImakitePostPackage(manifestPath, "2026-12-03"), /日付/);
  await fs.writeFile(manifest.posts[1].image.path, Buffer.concat([png, Buffer.from("changed")]));
  await assert.rejects(verifyImakitePostPackage(manifestPath, "2026-12-02"), /変更/);
  await fs.writeFile(manifest.posts[1].image.path, png);
  await fs.writeFile(manifest.posts[0].textFile, "古い本文");
  await assert.rejects(verifyImakitePostPackage(manifestPath, "2026-12-02"), /変更/);
});

test("rejects wrong reply targets and swapped or unrelated attachment paths", async (t) => {
  const input = await fixture(t);
  const { manifestPath, manifest } = await writeImakitePostPackage(input);
  manifest.posts[1].replyTo = null;
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyImakitePostPackage(manifestPath, "2026-12-02"), /構成/);
  manifest.posts[1].replyTo = "post1";
  manifest.posts[0].image.path = manifest.posts[1].image.path;
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyImakitePostPackage(manifestPath, "2026-12-02"), /対応/);
});

test("saves both verified images to the established filenames and leaves them intact on verification failure", async (t) => {
  const input = await fixture(t);
  const { manifestPath, manifest } = await writeImakitePostPackage(input);
  const captureDirectory = path.join(input.outDir, "imakite-captures");
  const images = await saveImakiteCaptureImages(manifestPath, "2026-12-02", captureDirectory);
  assert.deepEqual(images.map((image) => path.basename(image.path)), ["imakite-top1.png", "imakite-top12.png"]);
  assert.deepEqual(await fs.readFile(images[0].path), png);
  assert.deepEqual(await fs.readFile(images[1].path), png);
  await fs.writeFile(manifest.posts[1].image.path, "broken image");
  await assert.rejects(saveImakiteCaptureImages(manifestPath, "2026-12-02", captureDirectory), /変更/);
  assert.deepEqual(await fs.readFile(images[0].path), png);
  assert.deepEqual(await fs.readFile(images[1].path), png);
});
