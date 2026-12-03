import type { ReactNode, Ref } from "react";

type Props = {
  displayName: string;
  counts: { label: string; count: number }[];
  maxCount: number;
  footer?: ReactNode;
  ref?: Ref<HTMLDivElement>;
};

/** Shared markup: callers supply the visible rows and retain their own auth policy. */
export function NandatteChart({ displayName, counts, maxCount, footer, ref }: Props) {
  return (
    <div ref={ref} className="space-y-6">
      <div>
        <h2 className="font-mincho-jp text-2xl font-medium leading-tight sm:text-3xl">
          {displayName}ってこんなグループ「ナンダッテ」
        </h2>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-zinc-500">上位5件をハイライト / ログインで6位以下も表示</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:gap-x-6">
        {counts.length === 0 && <p className="text-sm text-zinc-400 col-span-2">まだ投票がありません。</p>}
        {counts.map((item, index) => (
          <div key={`${item.label}-${index}`} className="px-1 py-2" data-nandatte-metric="true">
            <div className="flex items-center justify-between gap-4 text-sm">
              <span className="font-medium">{index + 1}. {item.label}</span>
              <span className="text-zinc-700">{item.count}</span>
            </div>
            <div className="mt-2 h-4 w-full bg-zinc-200">
              <div className={`h-4 ${index < 5 ? "bg-zinc-700" : "bg-zinc-600"}`}
                style={{ width: `${maxCount ? Math.round((item.count / maxCount) * 100) : 0}%` }} />
            </div>
          </div>
        ))}
        {footer}
      </div>
    </div>
  );
}
