export function extractTweetId(url: string): string | null {
  const match = url.trim().match(
    /^https?:\/\/(?:(?:www|mobile)\.)?(?:twitter|x)\.com\/(?:[a-z0-9_]+|i\/web)\/status(?:es)?\/(\d{1,20})(?:[/?#]|$)/i
  );
  return match?.[1] ?? null;
}
