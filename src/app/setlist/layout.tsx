import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "セットリー アイドルのセットリスト | IDOL CROSSING - アイドルと音楽の情報交差点「アイドルクロッシング」",
  description: "アイドルのライブで披露された曲（セットリスト）をまとめて紹介します。",
};

export default function SetlistLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--ui-page)] text-[var(--ui-text)]">
      {children}
    </div>
  );
}
