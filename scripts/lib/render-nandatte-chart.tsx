import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { NandatteChart } from "../../src/components/nandatte-chart";
import { captureNandatteChart, sortNandatteCounts } from "../../src/lib/nandatte-chart-capture";

export async function renderAndCapture(displayName: string, metricCounts: { label: string; count: number }[]) {
  const host = document.getElementById("chart-root");
  if (!host) throw new Error("チャートの描画先がありません。");
  const counts = sortNandatteCounts(metricCounts);
  const root = createRoot(host);
  flushSync(() => root.render(
    <NandatteChart displayName={displayName} counts={counts} maxCount={counts[0]?.count ?? 0}
      footer={<div className="col-span-2 flex items-center justify-between gap-3 px-1 py-2">
        <div className="text-sm text-zinc-600" />
        <button type="button" data-capture-ignore="true"
          className="inline-flex h-fit w-fit items-center rounded-full bg-black px-4 py-2 text-xs font-bold text-white">
          チャートをキャプチャ
        </button>
      </div>} />
  ));
  const chart = host.firstElementChild as HTMLElement;
  if (chart.querySelectorAll("[data-nandatte-metric]").length !== counts.length) {
    throw new Error("投票結果の全項目を描画できませんでした。");
  }
  return { dataUrl: await captureNandatteChart(chart), metricCount: counts.length };
}
