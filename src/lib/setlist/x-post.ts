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

type FxMedia = { type?: string; url?: string };
type FxTweet = {
  text?: string;
  raw_text?: { text?: string };
  created_timestamp?: number;
  created_at?: string;
  is_note_tweet?: boolean;
  author?: { screen_name?: string; name?: string };
  media?: { all?: FxMedia[]; photos?: FxMedia[] };
  quote?: FxTweet;
};

function fxImages(tweet: FxTweet | undefined): string[] {
  if (!tweet?.media) return [];
  const items = tweet.media.photos ?? (tweet.media.all ?? []).filter((m) => m.type === "photo");
  // Drop "?name=orig" so the URL has the same shape as the embed endpoint's (callers add "?name=large").
  return items.map((m) => m.url?.split("?")[0]).filter((u): u is string => !!u);
}

function fxText(tweet: FxTweet): string {
  // raw_text keeps the t.co links (needed to follow links to Spotify playlists); text drops them.
  return tweet.raw_text?.text ?? tweet.text ?? "";
}

/**
 * Reads one post through FixTweet's public API (api.fxtwitter.com). No key and no cost.
 * Used first because X's embed endpoint has answered "Forbidden." for every post since
 * about 2026-12-16.
 */
async function fetchViaFxTwitter(tweetId: string, url: string): Promise<XPost> {
  const res = await fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
    headers: { "User-Agent": "musicite-setlist/1.0" },
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { code?: number; message?: string; tweet?: FxTweet } | null;
  const tweet = json?.tweet;
  if (!res.ok || !tweet) {
    throw new Error(`fxtwitter ${json?.code ?? res.status}: ${json?.message ?? res.statusText}`);
  }
  const images = Array.from(new Set([...fxImages(tweet), ...fxImages(tweet.quote)]));
  const quotedText = tweet.quote ? `\n\n[引用元の投稿]\n${fxText(tweet.quote)}` : "";
  const postedAt = tweet.created_timestamp
    ? new Date(tweet.created_timestamp * 1000).toISOString()
    : tweet.created_at
      ? new Date(tweet.created_at).toISOString()
      : null;
  return {
    tweetId,
    url,
    authorHandle: tweet.author?.screen_name ?? null,
    authorName: tweet.author?.name ?? null,
    postedAt,
    text: `${fxText(tweet)}${quotedText}`,
    imageUrls: images.slice(0, 6),
    truncated: false,
  };
}

/**
 * Reads one post through the public embed (syndication) endpoint that react-tweet uses.
 * No X API key and no cost. It is not an official API, so it may break.
 */
async function fetchViaSyndication(tweetId: string, url: string): Promise<XPost> {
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

/**
 * Reads one post (text, images, author, date) without an X API key. Tries FixTweet first,
 * then X's embed endpoint. Neither is an official API, so the ingest endpoint also accepts
 * pasted text.
 */
export async function fetchXPost(tweetId: string, url: string): Promise<XPost> {
  const errors: string[] = [];
  for (const read of [fetchViaFxTwitter, fetchViaSyndication]) {
    try {
      return await read(tweetId, url);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(errors.join(" / "));
}
