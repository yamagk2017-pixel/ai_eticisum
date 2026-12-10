import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { captureNandatteUpdates, loadNandatteUpdates } from "./capture-nandatte.mjs";

const snapshot = await loadNandatteUpdates();
const parent = path.resolve("tmp/nandatte-designs", snapshot.announcement.publicationDate);
await fs.mkdir(parent, { recursive: true });
const directory = await fs.mkdtemp(path.join(parent, "preview-"));
const variants = [
  { theme: "neon", layout: "collage", label: "01 / NEON POP", description: "通常版 · ネオン＆ステッカー" },
  { theme: "christmas", layout: "collage", label: "02 / CHRISTMAS", description: "季節の試作 · クリスマス" },
  { theme: "yearend", layout: "collage", label: "03 / YEAR-END", description: "季節の試作 · 年末フィーバー" },
];
const results = [];
for (const variant of variants) {
  const capture = await captureNandatteUpdates({ snapshot, outDir: path.join(directory, variant.theme), design: variant });
  results.push({ ...variant, file: capture.file, event: capture.event, design: capture.design,
    chartData: capture.chartData, artistImageUrl: capture.artistImageUrl, detailUrl: capture.detailUrl });
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 700 }, deviceScaleFactor: 1 });
  await page.setContent('<html lang="ja"><head><style>*{box-sizing:border-box}body{margin:0;padding:32px;background:#eeeaf3;color:#241337;font-family:Arial,sans-serif}h1{margin:0 0 9px;font-size:28px}p{margin:0 0 24px;font-size:15px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}h2{font-size:20px;margin:0 0 8px}.description{font-size:14px;margin-bottom:16px}img{width:100%;height:auto;display:block}</style></head><body><h1>ナンダッテ / 派手さを楽しむ、3つのデザイン案</h1><p>同じ生成日のデータ・写真で比較。クリスマス版と年末版は季節テーマの試作です。</p><div class="grid"></div></body></html>');
  const cards = await Promise.all(results.map(async result => ({ label: result.label, description: result.description,
    image: `data:image/png;base64,${(await fs.readFile(result.file)).toString("base64")}` })));
  await page.evaluate(cards => {
    const grid = document.querySelector(".grid")!;
    for (const card of cards) {
      const section = document.createElement("section");
      const title = document.createElement("h2"); title.textContent = card.label;
      const description = document.createElement("p"); description.textContent = card.description; description.className = "description";
      const photo = document.createElement("img"); photo.src = card.image;
      section.append(title, description, photo); grid.append(section);
    }
  }, cards);
  await page.evaluate(async () => { await Promise.all([...document.images].map(image => image.decode())); });
  const comparisonFile = path.join(directory, "comparison.png");
  await page.screenshot({ path: comparisonFile, fullPage: true });
  const manifest = { publicationDate: snapshot.announcement.publicationDate, groupName: snapshot.announcement.groups[0].name,
    text: snapshot.announcement.text, results, comparisonFile, createdAt: new Date().toISOString() };
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
} finally { await browser.close(); }
