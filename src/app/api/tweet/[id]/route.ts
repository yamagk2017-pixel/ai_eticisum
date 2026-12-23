import { NextResponse } from "next/server";
import { extractTweetId } from "@/lib/buzzttara/tweet-url";

// Admin preflight only. Public cards use X's widget and never render oEmbed HTML.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) {
    return NextResponse.json({ data: null, error: "投稿IDが無効です。" }, { status: 400 });
  }

  const url = new URL("https://publish.twitter.com/oembed");
  url.searchParams.set("url", `https://twitter.com/i/status/${id}`);
  url.searchParams.set("omit_script", "true");

  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (response.status === 404) {
      return NextResponse.json(
        { data: null, notFound: true, error: "投稿が見つからないか、非公開のため埋め込めません。" },
        { status: 404 }
      );
    }
    if (response.ok) {
      const post = await response.json();
      if (
        typeof post?.url === "string" && extractTweetId(post.url) === id &&
        typeof post.html === "string" && post.html.trim()
      ) {
        return NextResponse.json({ data: { id } });
      }
    }
  } catch {
    // Treat invalid responses and timeouts as temporary failures, not missing posts.
  }

  return NextResponse.json(
    { data: null, error: "Xの埋め込みを確認できませんでした。時間を置いて再試行してください。" },
    { status: 502 }
  );
}
