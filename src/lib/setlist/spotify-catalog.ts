import type { SupabaseClient } from "@supabase/supabase-js";

const REFRESH_AFTER_MS = 7 * 24 * 3600 * 1000;
const MAX_ALBUMS = 80;

type ExternalIdRow = { external_id: string | null; url: string | null };

function resolveArtistId(row: ExternalIdRow) {
  const raw = row.external_id?.trim();
  if (raw) {
    const uri = raw.match(/^spotify:artist:([A-Za-z0-9]+)$/);
    if (uri) return uri[1];
    if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
  }
  const m = row.url?.match(/\/artist\/([A-Za-z0-9]+)/);
  return m?.[1] ?? null;
}

async function getToken() {
  const id = process.env.SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Spotify token error: ${res.status}`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error("Spotify token missing");
  return json.access_token;
}

async function spotifyGet<T>(token: string, url: string): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after") ?? "2");
      await new Promise((r) => setTimeout(r, Math.min(wait, 10) * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`Spotify ${res.status} for ${url}`);
    return (await res.json()) as T;
  }
  throw new Error(`Spotify rate limited for ${url}`);
}

type Paged<T> = { items: T[]; next: string | null };
type Album = { id: string; release_date?: string };
type Track = { id: string; name: string };

/**
 * Keeps imd.setlist_spotify_tracks fresh for one group (artist albums + album tracks;
 * the batch /albums and /tracks endpoints were removed in Feb 2026).
 * Returns false when the group has no Spotify artist id.
 */
export async function ensureSpotifyCatalog(supabase: SupabaseClient, groupId: string, force = false) {
  if (!force) {
    const latest = await supabase
      .schema("imd")
      .from("setlist_spotify_tracks")
      .select("fetched_at")
      .eq("group_id", groupId)
      .order("fetched_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.data?.fetched_at && Date.now() - Date.parse(latest.data.fetched_at) < REFRESH_AFTER_MS) {
      return true;
    }
  }

  const ext = await supabase
    .schema("imd")
    .from("external_ids")
    .select("external_id,url")
    .eq("group_id", groupId)
    .eq("service", "spotify")
    .limit(1)
    .maybeSingle();
  const artistId = ext.data ? resolveArtistId(ext.data as ExternalIdRow) : null;
  if (!artistId) return false;

  const token = await getToken();
  const albums: Album[] = [];
  let next: string | null =
    `https://api.spotify.com/v1/artists/${artistId}/albums?include_groups=album,single&market=JP&limit=50`;
  while (next && albums.length < MAX_ALBUMS) {
    const page: Paged<Album> = await spotifyGet<Paged<Album>>(token, next);
    albums.push(...page.items);
    next = page.next;
  }

  const rows: Array<{ group_id: string; track_id: string; name: string; album_release_date: string | null; fetched_at: string }> = [];
  const fetchedAt = new Date().toISOString();
  for (const album of albums.slice(0, MAX_ALBUMS)) {
    let trackUrl: string | null = `https://api.spotify.com/v1/albums/${album.id}/tracks?market=JP&limit=50`;
    while (trackUrl) {
      const page: Paged<Track> = await spotifyGet<Paged<Track>>(token, trackUrl);
      for (const t of page.items) {
        rows.push({
          group_id: groupId,
          track_id: t.id,
          name: t.name,
          album_release_date: album.release_date ?? null,
          fetched_at: fetchedAt,
        });
      }
      trackUrl = page.next;
    }
  }

  const unique = Array.from(new Map(rows.map((r) => [r.track_id, r])).values());
  if (unique.length > 0) {
    const up = await supabase.schema("imd").from("setlist_spotify_tracks").upsert(unique, {
      onConflict: "group_id,track_id",
    });
    if (up.error) throw new Error(`Spotify cache write failed: ${up.error.message}`);
  }
  return true;
}
