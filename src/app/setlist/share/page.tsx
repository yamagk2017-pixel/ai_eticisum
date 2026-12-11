import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareClient } from "./share-client";

export const metadata: Metadata = {
  title: "セットリーに送る",
  robots: { index: false, follow: false },
};

export default function SetlistSharePage() {
  return (
    <Suspense fallback={null}>
      <ShareClient />
    </Suspense>
  );
}
