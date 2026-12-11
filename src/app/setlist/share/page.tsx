import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareClient } from "./share-client";
import { SetlistMain } from "../setlist-main";

export const metadata: Metadata = {
  title: "セットリーに送る",
  robots: { index: false, follow: false },
};

export default function SetlistSharePage() {
  return (
    <SetlistMain>
      <Suspense fallback={null}>
        <ShareClient />
      </Suspense>
    </SetlistMain>
  );
}
