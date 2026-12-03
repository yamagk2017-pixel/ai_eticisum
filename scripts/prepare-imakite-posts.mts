import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServerClient } from "../src/lib/supabase/server.ts";
import { japanDate, loadDailyAnnouncement, normalizeDate, saveDailyAnnouncement } from "../src/lib/imakite-daily-announcement.ts";
import { captureImakite } from "./capture-imakite.mjs";
import { saveImakiteCaptureImages, verifyImakitePostPackage, writeImakitePostPackage } from "./lib/imakite-post-package.mjs";

async function run() {
  const args = process.argv.slice(2);
  const verifyIndex = args.indexOf("--verify");
  if (verifyIndex >= 0) {
    const manifestPath = args[verifyIndex + 1];
    if (!manifestPath) throw new Error("--verify に manifest.json を指定してください。");
    const result = await verifyImakitePostPackage(manifestPath, japanDate());
    console.log(JSON.stringify({ ok: true, manifestPath, publicationDate: result.publicationDate, posts: result.posts }, null, 2));
    return;
  }
  const dateArg = args.find((arg) => arg.startsWith("--date="));
  if (args.some((arg) => arg !== dateArg)) throw new Error("使用方法: npm run prepare:imakite-posts -- [--date=集計日] または --verify manifest.json");
  const date = dateArg ? normalizeDate(dateArg.slice(7)) : undefined;
  if (dateArg && !date) throw new Error("集計日が不正です。");
  const client = createServerClient({ requireServiceRole: true, noStore: true });
  const state = await loadDailyAnnouncement(client, date ?? undefined);
  const announcement = state.generated;
  if (announcement.status !== "ready") throw new Error(announcement.issues.join("\n"));
  if (state.saved && (state.saved.announcement.post1 !== announcement.post1 || state.saved.announcement.post2 !== announcement.post2)) {
    throw new Error("保存済み本文の生成元が最新情報と異なります。管理画面で本文を確認し、再生成・保存してください。");
  }
  const ranking = await client.schema("ihc").from("daily_top20")
    .select("rank,artist_name,score,latest_track_name").eq("snapshot_date", announcement.snapshotDate).order("rank");
  if (ranking.error || ranking.data?.length !== 20) throw new Error("画像との照合に必要な20件のランキングを取得できません。");
  const parent = path.resolve(process.env.IMAKITE_POSTS_OUT_DIR ?? "tmp/imakite-posts", announcement.publicationDate);
  await fs.mkdir(parent, { recursive: true });
  const outDir = await fs.mkdtemp(path.join(parent, "run-"));
  const capture = await captureImakite({ outDir, expectedSnapshotDate: announcement.snapshotDate, expectedRows: ranking.data });
  const latest = await loadDailyAnnouncement(client, announcement.snapshotDate);
  if (latest.generated.status !== "ready" || latest.generated.post1 !== announcement.post1 || latest.generated.post2 !== announcement.post2 ||
    latest.saved?.post1 !== state.saved?.post1 || latest.saved?.post2 !== state.saved?.post2) {
    throw new Error("画像生成中に本文・ランキング・確認状況が変わりました。再実行してください。");
  }
  const drafts = state.saved ? { post1: state.saved.post1, post2: state.saved.post2 } : undefined;
  await saveDailyAnnouncement(client, announcement, drafts);
  const result = await writeImakitePostPackage({ announcement, drafts, capture, outDir });
  const captureOutDir = path.resolve(process.env.IMAKITE_CAPTURE_OUT_DIR ?? "tmp/imakite-captures");
  const images = await saveImakiteCaptureImages(result.manifestPath, announcement.publicationDate, captureOutDir);
  console.log(JSON.stringify({ ok: true, publicationDate: announcement.publicationDate, groupName: announcement.groupName,
    outDir: captureOutDir, images, packageDir: outDir, manifestPath: result.manifestPath, posts: result.manifest.posts }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
