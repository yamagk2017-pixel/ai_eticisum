import type { ReactNode } from "react";

/**
 * Page body for the setlist pages other than the detail page.
 * `wide` matches the news archive width (card grid); the default is a narrow single column (share form).
 */
export function SetlistMain({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const width = wide ? "max-w-6xl py-12 sm:px-12" : "max-w-3xl pb-16 pt-10 sm:px-10";
  return <main className={`mx-auto flex w-full flex-col gap-8 px-6 ${width}`}>{children}</main>;
}
