import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_URL = "https://www.musicite.net/imakite";
const DEFAULT_OUT_DIR = path.resolve(process.cwd(), "tmp", "imakite-captures");

const CLIPS = [
  {
    name: "imakite-top1.png",
    clip: { x: 183, y: 418, width: 714, height: 522 },
  },
  {
    name: "imakite-top12.png",
    clip: { x: 182, y: 417, width: 1076, height: 1332 },
  },
];

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    console.error("playwright が見つかりません。先に `npm install -D playwright` を実行してください。");
    throw new Error("playwright が見つかりません。");
  }
}

/**
 * Keep the existing viewport and two clip rectangles for both CLI and post preparation.
 * @param {{ outDir?: string, expectedSnapshotDate?: string, expectedRows?: Array<{rank:number, artist_name:string, score:number|string, latest_track_name:string|null}> }} [options]
 */
export async function captureImakite(options = {}) {
  const url = process.env.IMAKITE_CAPTURE_URL ?? DEFAULT_URL;
  const outDir = path.resolve(options.outDir ?? process.env.IMAKITE_CAPTURE_OUT_DIR ?? DEFAULT_OUT_DIR);
  const waitMs = Number(process.env.IMAKITE_CAPTURE_WAIT_MS ?? "1200");
  if (!Number.isFinite(waitMs) || waitMs < 0) throw new Error("IMAKITE_CAPTURE_WAIT_MS が不正です。");

  await fs.mkdir(outDir, { recursive: true });

  const playwright = await loadPlaywright();
  const browser = await playwright.chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 3200 },
      deviceScaleFactor: 2,
    });

    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
    if (!response?.ok()) throw new Error(`キャプチャ対象を表示できません: ${response?.status()}`);
    await page.waitForFunction((count) => document.querySelectorAll("main article").length >= count,
      options.expectedRows?.length ?? 12, { timeout: 60000 });
    if (options.expectedSnapshotDate) {
      const [year, month, day] = options.expectedSnapshotDate.split("-");
      const expected = `${year}年${month}月${day}日付`;
      const actual = (await page.locator("main section").first().locator("p").first().innerText()).trim();
      if (actual !== expected) throw new Error(`本文と画像の集計日が異なります（本文: ${expected}、画像: ${actual}）。`);
    }
    const articles = page.locator("main article");
    for (let index = 0; index < (options.expectedRows?.length ?? 0); index++) {
      const row = options.expectedRows[index];
      const article = articles.nth(index);
      const name = (await article.locator("h3").innerText()).trim();
      const text = await article.innerText();
      if (name !== row.artist_name || !text.includes(`${row.rank}位`) ||
        !text.includes(`${Number(row.score).toFixed(2)} pts`) ||
        (row.latest_track_name && !text.includes(`♪ ${row.latest_track_name}`))) {
        throw new Error(`本文と画像の${row.rank}位のデータが異なります。再取得してください。`);
      }
    }
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => Array.from(document.querySelectorAll("main article")).slice(0, 12)
      .every((article) => Array.from(article.querySelectorAll("img")).every((img) => img.complete && img.naturalWidth > 0)),
      null, { timeout: 30000 });
    await page.waitForTimeout(waitMs);

    const written = [];
    for (const item of CLIPS) {
      const outPath = path.join(outDir, item.name);
      await page.screenshot({ path: outPath, clip: item.clip });
      written.push(outPath);
    }

    return { ok: true, url, outDir, files: written };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  captureImakite().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
