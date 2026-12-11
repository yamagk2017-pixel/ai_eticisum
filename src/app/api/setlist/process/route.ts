import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/setlist/auth";
import { processQueued, refreshSpotifyLinks } from "@/lib/setlist/process";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily cron, or by hand after imd.setlist_requeue_submission:
 * processes queued submissions, then refreshes Spotify links of recent setlists.
 */
export async function GET(request: Request) {
  if (!isAuthorized(request, null, true)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const processed = await processQueued(10);
    const spotify = await refreshSpotifyLinks(20);
    return NextResponse.json({ processed, spotify });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}

export const POST = GET;
