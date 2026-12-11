import { fetchTweet } from "react-tweet/api";

export type XPost = {
  tweetId: string;
  url: string;
  authorHandle: string | null;
  authorName: string | null;
  postedAt: string | null;
  text: string;
  imageUrls: string[];
  truncated: boolean;
};

const STATUS_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{5,25})/i;

/** Pulls the post id out of an X / Twitter URL, or out of free text that contains one. */
export function parseXPostUrl(input: string): { tweetId: string; url: string } | null {
  const match = input.match(STATUS_URL);
  if (!match) return null;
  return { tweetId: match[2], url: `https://x.com/${match[1]}/status/${match[2]}` };
}

type MediaLike = { type?: string; media_url_https?: string };
type TweetLike = {
  id_str?: string;
  text?: string;
  created_at?: string;
  user?: { screen_name?: string; name?: string };
  note_tweet?: unknown;
  mediaDetails?: MediaLike[];
  photos?: Array<{ url?: string }>;
  quoted_tweet?: TweetLike;
};

function collectImages(tweet: TweetLike | undefined): string[] {
  if (!tweet) return [];
  const fromMedia = (tweet.mediaDetails ?? [])
    .filter((m) => m.type === "photo" && m.media_url_https)
    .map((m) => m.media_url_https as string);
  const fromPhotos = (tweet.photos ?? []).map((p) => p.url).filter((u): u is string => !!u);
  return [...fromMedia, ...fromPhotos];
}

/**
 * Reads one post through the public embed (syndication) endpoint that react-tweet uses.
 * No X API key and no cost. It is not an official API, so it may break; the ingest
 * endpoint therefore also accepts pasted text.
 */
export async function fetchXPost(tweetId: string, url: string): Promise<XPost> {
  const { data, notFound, tombstone } = await fetchTweet(tweetId);
  if (notFound || tombstone || !data) {
    throw new Error(notFound ? "post not found" : tombstone ? "post unavailable" : "empty post");
  }
  const tweet = data as unknown as TweetLike;
  const images = Array.from(new Set([...collectImages(tweet), ...collectImages(tweet.quoted_tweet)]));
  const quotedText = tweet.quoted_tweet?.text ? `\n\n[引用元の投稿]\n${tweet.quoted_tweet.text}` : "";

  return {
    tweetId,
    url,
    authorHandle: tweet.user?.screen_name ?? null,
    authorName: tweet.user?.name ?? null,
    postedAt: tweet.created_at ?? null,
    text: `${tweet.text ?? ""}${quotedText}`,
    imageUrls: images.slice(0, 6),
    truncated: !!tweet.note_tweet,
  };
}
