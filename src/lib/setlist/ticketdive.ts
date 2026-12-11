import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTicketDiveHtml, type ParsedEvent } from "@/lib/buzzttara/ticketdive-scraper";

export type TicketDiveMatch = {
  eventName: string;
  eventDate: string; // YYYY-MM-DD
  venueName: string | null;
  eventUrl: string | null;
};

function toIsoDate(value: string) {
  const m = value.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function jstDate(iso: string, offsetDays: number) {
  const ts = Date.parse(iso) + 9 * 3600 * 1000 + offsetDays * 24 * 3600 * 1000;
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Finds the one TicketDive event of this group on the post's day or the day before (JST).
 * Looks at the live artist page and at public.events (filled daily by the BUZZTTARA cron).
 * Returns null when there is no candidate or more than one.
 */
export async function findTicketDiveEvent(
  supabase: SupabaseClient,
  groupId: string,
  postedAt: string | null,
): Promise<TicketDiveMatch | null> {
  if (!postedAt || Number.isNaN(Date.parse(postedAt))) return null;
  const days = new Set([jstDate(postedAt, 0), jstDate(postedAt, -1)]);

  const ext = await supabase
    .schema("imd")
    .from("external_ids")
    .select("external_id,url")
    .eq("group_id", groupId)
    .eq("service", "ticketdive")
    .limit(1)
    .maybeSingle();
  const tdId =
    ext.data?.external_id?.trim() ||
    (ext.data?.url as string | null | undefined)?.match(/ticketdive\.com\/artist\/([^/?#]+)/i)?.[1] ||
    null;

  const candidates: TicketDiveMatch[] = [];

  if (tdId) {
    try {
      const res = await fetch(`https://ticketdive.com/artist/${tdId}`, {
        headers: { "User-Agent": "MusiciteBot/1.0 (+https://www.musicite.net/setlist)" },
        cache: "no-store",
      });
      if (res.ok) {
        const events: ParsedEvent[] = parseTicketDiveHtml(await res.text());
        for (const e of events) {
          const date = toIsoDate(e.eventDate);
          if (date && days.has(date)) {
            candidates.push({ eventName: e.eventName, eventDate: date, venueName: e.venueName || null, eventUrl: e.eventUrl });
          }
        }
      }
    } catch {
      // fall through to the stored events
    }
  }

  const stored = await supabase
    .from("events")
    .select("event_name,event_date,venue_name,event_url")
    .eq("group_id", groupId);
  for (const row of (stored.data ?? []) as Array<{
    event_name: string | null;
    event_date: string | null;
    venue_name: string | null;
    event_url: string | null;
  }>) {
    const date = row.event_date ? toIsoDate(row.event_date) : null;
    if (date && days.has(date) && row.event_name) {
      candidates.push({ eventName: row.event_name, eventDate: date, venueName: row.venue_name, eventUrl: row.event_url });
    }
  }

  const unique = Array.from(new Map(candidates.map((c) => [c.eventUrl ?? `${c.eventDate}|${c.eventName}`, c])).values());
  return unique.length === 1 ? unique[0] : null;
}
