import { toPng } from "html-to-image";

/** The detail-page button and the local announcement generator use this encoder. */
export async function captureNandatteChart(element: HTMLElement) {
  await document.fonts.ready;
  const elementBackground = window.getComputedStyle(element).backgroundColor;
  return toPng(element, {
    backgroundColor: elementBackground === "rgba(0, 0, 0, 0)" || elementBackground === "transparent"
      ? window.getComputedStyle(document.body).backgroundColor : elementBackground,
    cacheBust: true,
    pixelRatio: 2,
    filter: (node) => !(node instanceof HTMLElement && node.dataset.captureIgnore === "true"),
  });
}

export function sortNandatteCounts<T extends { label: string; count: number }>(counts: T[]): T[] {
  return [...counts].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ja"));
}
