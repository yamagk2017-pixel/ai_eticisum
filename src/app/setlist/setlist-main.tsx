import type { ReactNode } from "react";

/** Single-column page body for the list pages. The detail page uses its own wider two-column layout. */
export function SetlistMain({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 pb-16 pt-10 sm:px-10">{children}</main>;
}
