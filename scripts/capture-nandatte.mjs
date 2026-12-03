import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "esbuild";
import { buildNandatteUpdates } from "../src/lib/nandatte-announcement.ts";
import { validateNandatteChart } from "./lib/nandatte-chart-data.mjs";

const DEFAULT_URL = "https://www.musicite.net/nandatte";
export const NANDATTE_CAPTURE_DIR = path.resolve(process.env.NANDATTE_CAPTURE_OUT_DIR ?? "tmp/nandatte-captures");
export const NANDATTE_IMAGE_NAME = "nandatte-updates.png";

export async function loadNandatteUpdates() {
  const sourceUrl = process.env.NANDATTE_CAPTURE_URL ?? DEFAULT_URL;
  const apiUrl = new URL("/api/nandatte/rankings", sourceUrl);
  apiUrl.search = new URLSearchParams({ limit: "5", focus: "recent", _capture: randomUUID() }).toString();
  const response = await fetch(apiUrl, { cache: "no-store", signal: AbortSignal.timeout(60000) });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error ?? "NANDATTEの最新状況を取得できません。");
  if (!Array.isArray(payload.recentTop)) throw new Error("最新アップデートのデータが不正です。");
  const announcement = buildNandatteUpdates(payload.recentTop);
  return { sourceUrl, apiUrl: apiUrl.href, announcement };
}

/** Reuse the detail page's React chart and html-to-image encoder, without clicking/downloads. */
export async function captureNandatteUpdates(options = {}) {
  const { snapshot, outDir = NANDATTE_CAPTURE_DIR } = options;
  const current = snapshot ?? await loadNandatteUpdates();
  const first = current.announcement.groups[0];
  if (!first?.slug?.trim()) throw new Error("最新アップデート1組目の詳細ページを特定できません。");
  const detailUrl = new URL(`/nandatte/${encodeURIComponent(first.slug.trim())}`, current.sourceUrl);
  const detailApiUrl = new URL("/api/nandatte/group-detail", current.sourceUrl);
  detailApiUrl.search = new URLSearchParams({ slug: first.slug.trim(), _capture: randomUUID() }).toString();
  const response = await fetch(detailApiUrl, { cache: "no-store", signal: AbortSignal.timeout(60000) });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error ?? "投票結果を取得できません。");
  const chartData = validateNandatteChart(first, payload);
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("./lib/render-nandatte-chart.tsx", import.meta.url))],
    bundle: true, write: false, format: "iife", globalName: "NandatteCapture", platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const directory = path.resolve(outDir);
  await fs.mkdir(directory, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1800 }, deviceScaleFactor: 2, timezoneId: "Asia/Tokyo" });
    const pageResponse = await page.goto(detailUrl.href, { waitUntil: "domcontentloaded", timeout: 120000 });
    if (!pageResponse?.ok()) throw new Error(`詳細ページを表示できません: ${pageResponse?.status()}`);
    // Read the real detail page's chart width, styles and font classes. The isolated
    // render below is a local export document; it does not simulate an authenticated user.
    const heading = page.getByRole("heading", { name: `${chartData.group.name_ja}ってこんなグループ「ナンダッテ」`, exact: true });
    await heading.waitFor({ state: "visible", timeout: 60000 });
    const template = await heading.locator("..").locator("..").evaluate((chart) => ({
      width: chart.getBoundingClientRect().width,
      bodyClass: document.body.className,
      styles: [...document.querySelectorAll('link[rel="stylesheet"], style')].map((node) => {
        const clone = node.cloneNode(true);
        if (clone instanceof HTMLLinkElement) clone.href = node.href;
        return clone.outerHTML;
      }).join("\n"),
    }));
    if (template.width < 300) throw new Error("チャートの表示幅を取得できません。");
    await page.setContent('<!doctype html><html lang="ja" data-theme="pop"><head>' + template.styles +
      '</head><body><div id="chart-root"></div></body></html>', { waitUntil: "load", timeout: 60000 });
    await page.evaluate(({ width, bodyClass }) => {
      document.body.className = bodyClass;
      const root = document.getElementById("chart-root");
      root.style.width = `${width}px`;
      root.style.color = "var(--ui-text)";
    }, template);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(({ group, metricCounts }) =>
      window.NandatteCapture.renderAndCapture(group.name_ja, metricCounts), chartData);
    if (result.metricCount !== chartData.metricCounts.length || !result.dataUrl.startsWith("data:image/png;base64,")) {
      throw new Error("全項目のチャート画像を確認できません。");
    }
    const image = Buffer.from(result.dataUrl.slice("data:image/png;base64,".length), "base64");
    if (image.length < 1000 || image.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("PNG画像が不正です。");
    const file = path.join(directory, NANDATTE_IMAGE_NAME);
    await fs.writeFile(file, image);
    return { ...current, file, outDir: directory, detailUrl: detailUrl.href, chartData,
      captureMethod: "shared-detail-chart-html-to-image" };
  } finally { await browser.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  captureNandatteUpdates().then((result) => console.log(JSON.stringify({ ok: true, ...result }, null, 2))).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
