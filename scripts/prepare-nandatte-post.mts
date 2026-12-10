import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { captureNandatteUpdates, loadNandatteUpdates, NANDATTE_CAPTURE_DIR, NANDATTE_IMAGE_NAME } from "./capture-nandatte.mjs";
import { nandatteJapanDate } from "../src/lib/nandatte-announcement.ts";

async function run() {
  if (process.argv.length > 2) throw new Error("使用方法: npm run prepare:nandatte-post");
  const snapshot = await loadNandatteUpdates();
  const parent = path.resolve("tmp/nandatte-posts", snapshot.announcement.publicationDate);
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "run-"));
  const capture = await captureNandatteUpdates({ snapshot, outDir: directory });
  if (nandatteJapanDate() !== snapshot.announcement.publicationDate) throw new Error("生成中に日付が変わりました。再実行してください。");
  const image = await fs.readFile(capture.file);
  const textFile = path.join(directory, "post.txt");
  await fs.writeFile(textFile, snapshot.announcement.text + "\n", "utf8");
  await fs.mkdir(NANDATTE_CAPTURE_DIR, { recursive: true });
  const imageFile = path.join(NANDATTE_CAPTURE_DIR, NANDATTE_IMAGE_NAME);
  const temporary = `${imageFile}.${randomUUID()}.tmp`;
  try { await fs.copyFile(capture.file, temporary); await fs.rename(temporary, imageFile); }
  finally { await fs.unlink(temporary).catch(() => {}); }
  const manifest = { version: 2, status: "ready", ...snapshot.announcement, sourceUrl: snapshot.sourceUrl,
    detailUrl: capture.detailUrl, chartData: capture.chartData, captureMethod: capture.captureMethod, artistImageUrl: capture.artistImageUrl,
    design: capture.design, event: capture.event,
    imageFile, textFile, imageSha256: createHash("sha256").update(image).digest("hex"), packageDir: directory };
  const manifestPath = path.join(directory, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ ok: true, ...manifest, manifestPath }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
